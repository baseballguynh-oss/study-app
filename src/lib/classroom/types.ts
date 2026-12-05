export type GCourse = { id: string; name: string };

export type GItem = {
  kind: "coursework" | "announcement";
  id: string;
  courseId: string;
  title: string;
  body: string;
  link?: string;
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

export interface ClassroomGateway {
  exchangeCode(code: string, codeVerifier: string): Promise<{ refreshToken: string | null; scopes: string[] }>;
  refreshAccessToken(refreshToken: string): Promise<string>;
  /** Best-effort, never throws. */
  revoke(refreshToken: string): Promise<void>;
  listActiveCourses(accessToken: string): Promise<GCourse[]>;
  listCourseWork(accessToken: string, courseId: string): Promise<GItem[]>;
  listAnnouncements(accessToken: string, courseId: string): Promise<GItem[]>;
  listMySubmissions(accessToken: string, courseId: string): Promise<GSubmission[]>;
}
