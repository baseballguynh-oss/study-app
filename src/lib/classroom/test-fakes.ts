import { GoogleError, type ClassroomGateway, type GCourse, type GItem, type GSubmission } from "./types";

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
    async listCourseWork(accessToken, courseId) {
      enter("listCourseWork", [accessToken, courseId], courseId);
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
