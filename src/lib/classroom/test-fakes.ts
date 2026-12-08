import {
  GoogleError,
  type ClassroomGateway,
  type ClassroomRepo,
  type Connection,
  type DetectorInput,
  type DetectorResult,
  type GCourse,
  type GItem,
  type GSubmission,
  type Material,
  type ParseStatus,
  type TestDetector,
} from "./types";

export type FakeSeed = {
  courses?: GCourse[];
  /** Coursework per course id. */
  coursework?: Record<string, GItem[]>;
  /** Announcements per course id. */
  announcements?: Record<string, GItem[]>;
  /** Submissions per course id. */
  submissions?: Record<string, GSubmission[]>;
  exchange?: { refreshToken: string | null; scopes: string[] };
  accessToken?: string;
};

export type FakeMethod = keyof ClassroomGateway;
export type FakeCall = { method: FakeMethod; args: unknown[] };

export type FakeClassroomGateway = ClassroomGateway & {
  calls: FakeCall[];
  /** Makes `method` throw `error`; if `courseId` is given, only for calls on that course. */
  failWith(method: FakeMethod, error: GoogleError, courseId?: string): void;
  clearFailures(): void;
};

export function fakeClassroomGateway(seed: FakeSeed = {}): FakeClassroomGateway {
  const calls: FakeCall[] = [];
  const failures: { method: FakeMethod; error: GoogleError; courseId?: string }[] = [];

  function enter(method: FakeMethod, args: unknown[], courseId?: string): void {
    calls.push({ method, args });
    const f = failures.find((x) => x.method === method && (x.courseId === undefined || x.courseId === courseId));
    if (f) throw f.error;
  }

  return {
    calls,
    failWith(method, error, courseId) {
      failures.push({ method, error, courseId });
    },
    clearFailures() {
      failures.length = 0;
    },
    async exchangeCode(code, codeVerifier) {
      enter("exchangeCode", [code, codeVerifier]);
      return seed.exchange ?? { refreshToken: "fake-refresh-token", scopes: [] };
    },
    async refreshAccessToken(refreshToken) {
      enter("refreshAccessToken", [refreshToken]);
      return seed.accessToken ?? "fake-access-token";
    },
    async revoke(refreshToken) {
      calls.push({ method: "revoke", args: [refreshToken] });
    },
    async listActiveCourses(accessToken) {
      enter("listActiveCourses", [accessToken]);
      return [...(seed.courses ?? [])];
    },
    async listCourseWork(accessToken, courseId, opts) {
      enter("listCourseWork", opts === undefined ? [accessToken, courseId] : [accessToken, courseId, opts], courseId);
      return [...(seed.coursework?.[courseId] ?? [])];
    },
    async listAnnouncements(accessToken, courseId) {
      enter("listAnnouncements", [accessToken, courseId], courseId);
      return [...(seed.announcements?.[courseId] ?? [])];
    },
    async listMySubmissions(accessToken, courseId) {
      enter("listMySubmissions", [accessToken, courseId], courseId);
      return [...(seed.submissions?.[courseId] ?? [])];
    },
  };
}

// ---- ClassroomRepo fake ----

export type FakeConnection = Connection & { syncStartedAt: string | null; lastError: string | null };
export type FakeCourse = { id: string; userId: string; classroomId: string; name: string; active: boolean };
export type FakeItem = {
  id: string;
  userId: string;
  courseId: string;
  kind: GItem["kind"];
  classroomId: string;
  title: string;
  body: string;
  dueAt: string | null;
  postedAt: string;
  link: string | null;
  materials: Material[];
  contentHash: string;
  parsedHash: string | null;
  parseStatus: "pending" | ParseStatus;
  parseAttempts: number;
  parseStartedAt: string | null;
  turnedInAt: string | null;
};
export type FakeSyncedAssignment = {
  id: string;
  userId: string;
  sourceItemId: string;
  courseId: string;
  courseLabel: string;
  title: string;
  dueAt: string;
  source: "classroom";
  hiddenAt: string | null;
  completedAt: string | null;
};
export type FakeDetectedTest = {
  id: string;
  userId: string;
  sourceItemId: string;
  courseId: string;
  courseLabel: string;
  title: string;
  testDate: string;
  confidence: number;
  source: "detected";
  status: "candidate" | "confirmed" | "dismissed";
};
export type FakeUsage = { userId: string; date: string; parses: number; inputTokens: number; outputTokens: number; costMicroUsd: number };
export type FakeClassroomState = {
  connections: Map<string, FakeConnection>;
  courses: FakeCourse[];
  items: FakeItem[];
  assignments: FakeSyncedAssignment[];
  tests: FakeDetectedTest[];
  usage: FakeUsage[];
};

const LEASE_MS = 10 * 60_000;
const SYNC_DUE_MS = (3 * 60 + 50) * 60_000;
const ms = (s: string) => Date.parse(s);

/**
 * In-memory ClassroomRepo with the database's rules (see 20261205000001/000002): the 10-minute sync and parse
 * leases (failSync keeps the lease as back-off), course deactivation, change-aware item upserts, the narrow
 * assignment/test upserts, turned-in marking and the background-AI budget, and (20261205000003) hash-guarded detected
 * tests and parse claims limited to active connections below the daily cap. Writes for another user's
 * item or course are skipped (an item upsert against another user's course throws code 23503).
 */
export function fakeClassroomRepo(seed: Partial<FakeClassroomState> = {}): { repo: ClassroomRepo; state: FakeClassroomState } {
  const state: FakeClassroomState = {
    connections: new Map(seed.connections ?? []),
    courses: [...(seed.courses ?? [])],
    items: [...(seed.items ?? [])],
    assignments: [...(seed.assignments ?? [])],
    tests: [...(seed.tests ?? [])],
    usage: [...(seed.usage ?? [])],
  };
  let seq = 0;
  const nextId = () => `00000000-0000-4000-9000-${String(++seq).padStart(12, "0")}`;
  const ownItem = (userId: string, id: string) => state.items.find((i) => i.id === id && i.userId === userId);
  const ownCourse = (userId: string, id: string) => state.courses.some((c) => c.id === id && c.userId === userId);
  const leaseFree = (startedAt: string | null, now: Date) => startedAt === null || ms(startedAt) < now.getTime() - LEASE_MS;
  const usageOf = (userId: string, now: Date) => {
    const date = now.toISOString().slice(0, 10);
    let u = state.usage.find((x) => x.userId === userId && x.date === date);
    if (!u) state.usage.push((u = { userId, date, parses: 0, inputTokens: 0, outputTokens: 0, costMicroUsd: 0 }));
    return u;
  };

  const repo: ClassroomRepo = {
    async saveConnection(userId, sealedToken, scopes) {
      const prev = state.connections.get(userId);
      state.connections.set(userId, {
        userId,
        sealedToken,
        scopes: [...scopes],
        status: "active",
        lastSyncedAt: prev?.lastSyncedAt ?? null,
        syncStartedAt: null,
        lastError: null,
      });
    },
    async getConnection(userId) {
      const c = state.connections.get(userId);
      if (!c) return null;
      return { userId: c.userId, sealedToken: c.sealedToken, scopes: [...c.scopes], status: c.status, lastSyncedAt: c.lastSyncedAt };
    },
    async getConnectionStatus(userId) {
      const c = state.connections.get(userId);
      if (!c) return null;
      return { status: c.status, lastSyncedAt: c.lastSyncedAt, lastError: c.lastError };
    },
    async deleteConnection(userId) {
      state.connections.delete(userId);
    },

    async claimSyncBatch(limit, now) {
      const key = (c: FakeConnection) => c.syncStartedAt ?? c.lastSyncedAt;
      const picked = [...state.connections.values()]
        .filter(
          (c) =>
            c.status === "active" &&
            (c.lastSyncedAt === null || ms(c.lastSyncedAt) < now.getTime() - SYNC_DUE_MS) &&
            leaseFree(c.syncStartedAt, now),
        )
        .sort((a, b) => {
          const ka = key(a);
          const kb = key(b);
          return ka === kb ? 0 : ka === null ? -1 : kb === null ? 1 : ms(ka) - ms(kb);
        })
        .slice(0, limit);
      for (const c of picked) c.syncStartedAt = now.toISOString();
      return picked.map((c) => c.userId);
    },
    async claimUserSync(userId, minAgeMs, now) {
      if (!Number.isSafeInteger(minAgeMs) || minAgeMs < 0) throw new RangeError("minAgeMs must be a non-negative integer");
      const c = state.connections.get(userId);
      if (
        !c ||
        c.status !== "active" ||
        (c.lastSyncedAt !== null && ms(c.lastSyncedAt) >= now.getTime() - minAgeMs) ||
        !leaseFree(c.syncStartedAt, now)
      ) {
        return false;
      }
      c.syncStartedAt = now.toISOString();
      return true;
    },
    async finishSync(userId, now) {
      const c = state.connections.get(userId);
      if (c) Object.assign(c, { lastSyncedAt: now.toISOString(), syncStartedAt: null, lastError: null });
    },
    async failSync(userId, code, needsReconnect) {
      const c = state.connections.get(userId);
      if (!c) return;
      c.lastError = code;
      if (needsReconnect) c.status = "needs_reconnect";
    },
    async releaseSync(userId) {
      const c = state.connections.get(userId);
      if (c) c.syncStartedAt = null;
    },

    async upsertCourses(userId, courses) {
      const result = new Map<string, { id: string; name: string }>();
      for (const g of courses) {
        let c = state.courses.find((x) => x.userId === userId && x.classroomId === g.id);
        if (!c) state.courses.push((c = { id: nextId(), userId, classroomId: g.id, name: g.name, active: true }));
        Object.assign(c, { name: g.name, active: true });
        result.set(g.id, { id: c.id, name: c.name });
      }
      for (const c of state.courses) if (c.userId === userId && !result.has(c.classroomId)) c.active = false;
      return result;
    },
    async upsertItems(userId, items) {
      if (items.some((i) => !ownCourse(userId, i.courseId))) {
        throw Object.assign(new Error("upsert_classroom_items failed (23503)"), { code: "23503" });
      }
      const result = new Map<string, { id: string; changed: boolean }>();
      for (const i of items) {
        const fields = {
          courseId: i.courseId,
          title: i.title,
          body: i.body,
          dueAt: i.dueAt,
          postedAt: i.postedAt,
          link: i.link,
          materials: i.materials,
          contentHash: i.contentHash,
        };
        const existing = state.items.find((x) => x.userId === userId && x.kind === i.kind && x.classroomId === i.classroomId);
        const changed = !existing || existing.contentHash !== i.contentHash;
        if (!existing) {
          const created: FakeItem = {
            id: nextId(),
            userId,
            kind: i.kind,
            classroomId: i.classroomId,
            ...fields,
            parsedHash: null,
            parseStatus: "pending",
            parseAttempts: 0,
            parseStartedAt: null,
            turnedInAt: null,
          };
          state.items.push(created);
          result.set(`${i.kind}:${i.classroomId}`, { id: created.id, changed });
          continue;
        }
        Object.assign(existing, fields);
        if (changed) Object.assign(existing, { parseStatus: "pending", parseAttempts: 0, parseStartedAt: null });
        result.set(`${i.kind}:${i.classroomId}`, { id: existing.id, changed });
      }
      return result;
    },
    async upsertClassroomAssignments(userId, rows) {
      for (const r of rows) {
        if (!ownItem(userId, r.sourceItemId) || !ownCourse(userId, r.courseId)) continue;
        const fields = { title: r.title, dueAt: r.dueAt, courseLabel: r.courseLabel, courseId: r.courseId };
        const existing = state.assignments.find((a) => a.sourceItemId === r.sourceItemId);
        if (existing) {
          if (existing.userId === userId && existing.hiddenAt === null) Object.assign(existing, fields);
        } else {
          state.assignments.push({
            id: nextId(),
            userId,
            sourceItemId: r.sourceItemId,
            ...fields,
            source: "classroom",
            hiddenAt: null,
            completedAt: null,
          });
        }
      }
    },
    async markTurnedIn(userId, items) {
      for (const t of items) {
        const item = ownItem(userId, t.sourceItemId);
        const a = state.assignments.find((x) => x.sourceItemId === t.sourceItemId && x.userId === userId);
        if (!item || item.turnedInAt !== null || !a || a.hiddenAt !== null) continue;
        item.turnedInAt = t.turnedInAt;
        if (a.completedAt === null) a.completedAt = t.turnedInAt;
      }
    },

    async claimPendingItems(limit, opts, now) {
      const date = now.toISOString().slice(0, 10);
      const parsable = (userId: string) =>
        state.connections.get(userId)?.status === "active" &&
        (state.usage.find((u) => u.userId === userId && u.date === date)?.parses ?? 0) < opts.dailyCap;
      const picked = state.items
        .filter(
          (i) =>
            i.parseStatus === "pending" &&
            leaseFree(i.parseStartedAt, now) &&
            (opts.userId === undefined || i.userId === opts.userId) &&
            parsable(i.userId),
        )
        .sort((a, b) => ms(b.postedAt) - ms(a.postedAt) || a.id.localeCompare(b.id))
        .slice(0, limit);
      return picked.map((i) => {
        i.parseStartedAt = now.toISOString();
        return {
          id: i.id,
          userId: i.userId,
          kind: i.kind,
          title: i.title,
          body: i.body,
          dueAt: i.dueAt,
          postedAt: i.postedAt,
          courseId: i.courseId,
          courseName: state.courses.find((c) => c.id === i.courseId)?.name ?? "",
          contentHash: i.contentHash,
          parseAttempts: i.parseAttempts,
        };
      });
    },
    async finishParse(itemId, status, parsedHash) {
      const i = state.items.find((x) => x.id === itemId);
      if (i && i.contentHash === parsedHash) Object.assign(i, { parseStatus: status, parsedHash, parseStartedAt: null });
    },
    async bumpParseAttempt(itemId, contentHash) {
      const i = state.items.find((x) => x.id === itemId);
      if (!i) return 0;
      if (i.contentHash !== contentHash) return i.parseAttempts;
      i.parseAttempts += 1;
      i.parseStartedAt = null;
      return i.parseAttempts;
    },
    async upsertDetectedTest(userId, t, contentHash) {
      if (ownItem(userId, t.sourceItemId)?.contentHash !== contentHash || !ownCourse(userId, t.courseId)) return;
      const existing = state.tests.find((x) => x.sourceItemId === t.sourceItemId);
      if (existing) {
        if (existing.status === "candidate" && existing.userId === userId) {
          Object.assign(existing, { title: t.title, testDate: t.testDate, confidence: t.confidence });
        }
        return;
      }
      state.tests.push({ id: nextId(), userId, ...t, source: "detected", status: "candidate" });
    },
    async clearDetectedCandidate(userId, sourceItemId, contentHash) {
      if (ownItem(userId, sourceItemId)?.contentHash !== contentHash) return;
      const i = state.tests.findIndex(
        (x) => x.sourceItemId === sourceItemId && x.userId === userId && x.status === "candidate" && x.source === "detected",
      );
      if (i >= 0) state.tests.splice(i, 1);
    },

    async reserveParse(userId, cap, budgetMicroUsd, estimateMicroUsd, now) {
      if (estimateMicroUsd < 0) throw new Error("negative estimate");
      const date = now.toISOString().slice(0, 10);
      const spent = state.usage.filter((u) => u.date === date).reduce((s, u) => s + u.costMicroUsd, 0);
      if (spent + estimateMicroUsd > budgetMicroUsd) return "global_cap";
      const mine = state.usage.find((u) => u.userId === userId && u.date === date);
      if ((mine?.parses ?? 0) >= cap) return "user_cap";
      const u = usageOf(userId, now);
      u.parses += 1;
      u.costMicroUsd += estimateMicroUsd;
      return "ok";
    },
    async recordParseUsage(userId, inputTokens, outputTokens, costMicroUsd, reservedMicroUsd, now) {
      if ([inputTokens, outputTokens, costMicroUsd, reservedMicroUsd].some((n) => n < 0)) throw new Error("negative usage");
      const u = usageOf(userId, now);
      u.inputTokens += inputTokens;
      u.outputTokens += outputTokens;
      u.costMicroUsd += costMicroUsd - reservedMicroUsd;
    },
  };
  return { repo, state };
}

// ---- TestDetector fake ----

export type FakeTestDetector = TestDetector & { calls: DetectorInput[] };

/** Plays `script` in order, one entry per detect call: a DetectorResult is returned, an Error is thrown. */
export function fakeTestDetector(script: (DetectorResult | Error)[]): FakeTestDetector {
  const calls: DetectorInput[] = [];
  let n = 0;
  return {
    calls,
    async detect(input) {
      calls.push(input);
      const step = script[n++];
      if (step === undefined) throw new Error("fakeTestDetector: script exhausted");
      if (step instanceof Error) throw step;
      return step;
    },
  };
}
