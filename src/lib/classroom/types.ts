export type GCourse = { id: string; name: string };

/** An attachment of a coursework item or announcement: only its title and (https) link are kept, never its content. */
export type Material = { title: string; link: string | null };

export type GItem = {
  kind: "coursework" | "announcement";
  id: string;
  courseId: string;
  title: string;
  body: string;
  link?: string;
  /** At most 20; links are https only. */
  materials: Material[];
  postedAt: string; // ISO
  updatedAt: string; // ISO
  /** UTC per Google. */
  due?: { date: { year: number; month: number; day: number }; time?: { hours?: number; minutes?: number } };
};

export type GSubmission = { courseWorkId: string; state: string; updatedAt: string };

export type GoogleErrorCode =
  | "INVALID_GRANT"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  | "BAD_RESPONSE";

const MESSAGES: Record<GoogleErrorCode, string> = {
  INVALID_GRANT: "Google rejected the grant",
  UNAUTHORIZED: "Google rejected the credentials",
  FORBIDDEN: "Google denied access",
  RATE_LIMITED: "Google rate limit reached",
  UNAVAILABLE: "Google is unavailable",
  BAD_RESPONSE: "Google returned an unexpected response",
};

/** Carries a code only; the message is fixed per code and never contains tokens, secrets or response bodies. */
export class GoogleError extends Error {
  constructor(readonly code: GoogleErrorCode) {
    super(MESSAGES[code]);
    this.name = "GoogleError";
  }
}

export type ListCourseWorkOptions = { keepOlderDueFrom?: Date };

export interface ClassroomGateway {
  exchangeCode(code: string, codeVerifier: string): Promise<{ refreshToken: string | null; scopes: string[] }>;
  refreshAccessToken(refreshToken: string): Promise<string>;
  /** Best-effort, never throws. */
  revoke(refreshToken: string): Promise<void>;
  listActiveCourses(accessToken: string): Promise<GCourse[]>;
  /**
   * Coursework updated in the last 60 days, newest first; the first older item stops the listing. With
   * `keepOlderDueFrom` (first sync), an older item is kept when its due date (UTC) is on or after the day before
   * that date's UTC date, otherwise skipped, and the listing goes on (still bounded by the per-course cap and page limit).
   */
  listCourseWork(accessToken: string, courseId: string, opts?: ListCourseWorkOptions): Promise<GItem[]>;
  listAnnouncements(accessToken: string, courseId: string): Promise<GItem[]>;
  listMySubmissions(accessToken: string, courseId: string): Promise<GSubmission[]>;
}

// ---- Persistence (service role) ----

export type Connection = {
  userId: string;
  sealedToken: string;
  scopes: string[];
  status: "active" | "needs_reconnect";
  lastSyncedAt: string | null;
};

/** What the settings page may show: no token and no scopes. */
export type ConnectionStatus = {
  status: Connection["status"];
  lastSyncedAt: string | null;
  /** A short error code from the last failed sync, or null. */
  lastError: string | null;
};

export type ItemUpsert = {
  kind: GItem["kind"];
  classroomId: string;
  /** Our courses.id (uuid), not the Classroom course id. */
  courseId: string;
  title: string;
  body: string;
  dueAt: string | null;
  postedAt: string;
  link: string | null;
  materials: Material[];
  contentHash: string;
};

export type PendingItem = {
  id: string;
  userId: string;
  kind: GItem["kind"];
  title: string;
  body: string;
  dueAt: string | null;
  postedAt: string;
  /** Our courses.id (uuid). */
  courseId: string;
  courseName: string;
  contentHash: string;
  parseAttempts: number;
};

export type AssignmentUpsert = { sourceItemId: string; courseId: string; courseLabel: string; title: string; dueAt: string };
export type DetectedTestUpsert = {
  sourceItemId: string;
  courseId: string;
  courseLabel: string;
  title: string;
  testDate: string;
  confidence: number;
};
export type ParseStatus = "done" | "skipped" | "failed";
export type ReserveResult = "ok" | "user_cap" | "global_cap";

/**
 * Classroom persistence for the OAuth callback, the sync and parse jobs, and the Classroom settings page and actions.
 * Runs as the service role (no RLS), so every method that takes a userId scopes its writes to that user. Every
 * database error throws (codes only in logs).
 */
export interface ClassroomRepo {
  /** Stores the sealed refresh token; (re)connecting makes the connection active and clears last_error and the lease. */
  saveConnection(userId: string, sealedToken: string, scopes: string[]): Promise<void>;
  /** Includes the sealed token: server-side only (sync, disconnect), never for anything sent to the client. */
  getConnection(userId: string): Promise<Connection | null>;
  /** The connection's status without the token, for the settings page. */
  getConnectionStatus(userId: string): Promise<ConnectionStatus | null>;
  deleteConnection(userId: string): Promise<void>;

  /** Takes the 10-minute sync lease for up to `limit` due, active connections. */
  claimSyncBatch(limit: number, now: Date): Promise<string[]>;
  /** Takes the sync lease for one user if last synced over `minAgeMs` ago and no lease is live. */
  claimUserSync(userId: string, minAgeMs: number, now: Date): Promise<boolean>;
  /** last_synced_at = now; clears the lease and last_error. */
  finishSync(userId: string, now: Date): Promise<void>;
  /** Records the error code (and needs_reconnect); keeps the lease as back-off. */
  failSync(userId: string, code: string, needsReconnect: boolean): Promise<void>;
  /** Clears the lease only (a claim that never started). */
  releaseSync(userId: string): Promise<void>;

  /** Keyed by Classroom course id. The user's courses missing from `courses` become inactive. */
  upsertCourses(userId: string, courses: GCourse[]): Promise<Map<string, { id: string; name: string }>>;
  /**
   * Keyed `${kind}:${classroomId}`. `changed` = new row or new content hash; those go back to pending parse
   * (attempts 0, lease cleared). An unchanged item keeps its parse state.
   */
  upsertItems(userId: string, items: ItemUpsert[]): Promise<Map<string, { id: string; changed: boolean }>>;
  /**
   * Inserts source='classroom'; on conflict updates only title, due_at, course_label and course_id, and never a
   * hidden assignment.
   */
  upsertClassroomAssignments(userId: string, rows: AssignmentUpsert[]): Promise<void>;
  /**
   * Sets turned_in_at on items not yet marked that have a visible (not hidden) synced assignment, and completes
   * that assignment only where completed_at is null. Items already marked are left alone (a student who unchecked
   * "done" stays unchecked); an item without an assignment stays unmarked until one exists.
   */
  markTurnedIn(userId: string, items: { sourceItemId: string; turnedInAt: string }[]): Promise<void>;

  /**
   * Takes the 10-minute parse lease on up to `limit` pending items; newest posted first. Only items of users with an
   * active connection whose background parses today (UTC) are below `dailyCap`.
   */
  claimPendingItems(limit: number, opts: { userId?: string; dailyCap: number }, now: Date): Promise<PendingItem[]>;
  /**
   * Records status and parsed_hash and clears the parse lease, only while the item's content_hash still equals
   * `parsedHash` (the claimed PendingItem.contentHash). After a rehash it does nothing.
   */
  finishParse(itemId: string, status: ParseStatus, parsedHash: string): Promise<void>;
  /**
   * Increments parse_attempts and clears the parse lease while content_hash still equals `contentHash`; returns
   * the new count. After a rehash it does nothing and returns the current count (0 if the item is gone).
   */
  bumpParseAttempt(itemId: string, contentHash: string): Promise<number>;
  /**
   * Inserts a candidate; on conflict updates title, test_date and confidence only while still a candidate. Only
   * while the item's content hash still equals `contentHash` (the claimed one); after a rehash it does nothing.
   */
  upsertDetectedTest(userId: string, t: DetectedTestUpsert, contentHash: string): Promise<void>;
  /**
   * Deletes the item's still-candidate detected test when its current content (`contentHash`) yields none. Never a
   * confirmed or dismissed test; after a rehash it does nothing.
   */
  clearDetectedCandidate(userId: string, sourceItemId: string, contentHash: string): Promise<void>;

  reserveParse(userId: string, cap: number, budgetMicroUsd: number, estimateMicroUsd: number, now: Date): Promise<ReserveResult>;
  recordParseUsage(
    userId: string,
    inputTokens: number,
    outputTokens: number,
    costMicroUsd: number,
    reservedMicroUsd: number,
    now: Date,
  ): Promise<void>;
}

// ---- Test detection ----

export type DetectorInput = {
  courseName: string;
  kind: "coursework" | "announcement";
  title: string;
  body: string;
  /** YYYY-MM-DD in the student's zone. */
  postedOn: string;
  /** e.g. "Tuesday". */
  weekday: string;
};
export type Detection = { isTest: boolean; title: string | null; date: string | null; confidence: number };
export type DetectorResult =
  | { kind: "ok"; detection: Detection; inputTokens: number; outputTokens: number }
  | { kind: "refused"; inputTokens: number; outputTokens: number };
export interface TestDetector {
  /** Throws DetectorError / API errors; never put item text or model output in a message. */
  detect(input: DetectorInput): Promise<DetectorResult>;
}

export type DetectorErrorCode = "BAD_OUTPUT";

/** Carries a code only; the message is fixed and never contains the item text or the model output. */
export class DetectorError extends Error {
  constructor(readonly code: DetectorErrorCode) {
    super("The test detector returned an unusable response");
    this.name = "DetectorError";
  }
}
