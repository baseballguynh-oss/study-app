import { randomBytes } from "node:crypto";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { redirect } from "next/navigation";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fakeClassroomGateway, fakeClassroomRepo, type FakeClassroomGateway, type FakeConnection } from "@/lib/classroom/test-fakes";
import { sealToken } from "@/lib/classroom/token-box";
import { GoogleError, type ClassroomRepo, type TestDetector } from "@/lib/classroom/types";

const U = "00000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-06T12:00:00.000Z");
const KEY = randomBytes(32);
const REFRESH = "refresh-secret-abc";

const calls: string[] = [];
let repo: ClassroomRepo;
let repoState: ReturnType<typeof fakeClassroomRepo>["state"];
let gateway: FakeClassroomGateway;
let googleConfigured = true;
let parserConfigured = true;
const detector: TestDetector = { detect: vi.fn() };
const timeZoneOf = vi.fn(async () => "America/Chicago");

const requireStudent = vi.fn(async () => {
  calls.push("requireStudent");
  return U;
});
vi.mock("@/lib/auth/page-access", () => ({ requireStudent: () => requireStudent() }));
vi.mock("@/lib/classroom/config", () => ({
  classroomConfig: () => (googleConfigured ? { clientId: "id", clientSecret: "secret", tokenKey: KEY } : null),
  parserConfig: () => (parserConfigured ? { apiKey: "k", model: "claude-haiku-5-5", dailyBudgetMicroUsd: 1_000_000 } : null),
}));
vi.mock("@/lib/classroom/server", () => ({
  getClassroomRepo: () => {
    calls.push("repo");
    return repo;
  },
  getClassroomGateway: () => (googleConfigured ? gateway : null),
  getTestDetector: () => (parserConfigured ? detector : null),
  getTimeZoneOf: () => timeZoneOf,
}));
const syncUser = vi.fn();
vi.mock("@/lib/classroom/sync", () => ({ syncUser: (...a: unknown[]) => syncUser(...a) }));
const parsePendingItems = vi.fn();
vi.mock("@/lib/classroom/parse", () => ({ parsePendingItems: (...a: unknown[]) => parsePendingItems(...a) }));
const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

import { disconnectClassroomAction, syncNowAction } from "./actions";

const conn = (over: Partial<FakeConnection> = {}): FakeConnection => ({
  userId: U,
  sealedToken: sealToken(KEY, U, REFRESH),
  scopes: ["s"],
  status: "active",
  lastSyncedAt: null,
  syncStartedAt: null,
  lastError: null,
  ...over,
});
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  calls.length = 0;
  googleConfigured = true;
  parserConfigured = true;
  ({ repo, state: repoState } = fakeClassroomRepo({ connections: new Map([[U, conn()]]) }));
  gateway = fakeClassroomGateway();
  requireStudent.mockClear();
  revalidatePath.mockReset();
  timeZoneOf.mockClear();
  // The fake sync finishes the claimed lease like the real one.
  syncUser.mockReset().mockImplementation(async (deps: { repo: ClassroomRepo }, userId: string, _tz: string, now: Date) => {
    await deps.repo.finishSync(userId, now);
    return "synced";
  });
  parsePendingItems.mockReset().mockResolvedValue({ parsed: 0, candidates: 0, stoppedBy: "done" });
  errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  errorLog.mockRestore();
});

/** Every console.error argument is a short code or a fixed tag; no token, user id or message. */
function expectCodeOnlyLogs() {
  for (const args of errorLog.mock.calls) {
    for (const a of args) {
      expect(typeof a).toBe("string");
      expect(a as string).toMatch(/^\[?[A-Za-z0-9_.-]{1,64}\]?$/);
      expect(a).not.toContain(REFRESH);
      expect(a).not.toContain(U);
    }
  }
}

describe("disconnectClassroomAction", () => {
  test("revokes the plain refresh token, then deletes the connection, and revalidates the page, dashboard and planner", async () => {
    const del = vi.spyOn(repo, "deleteConnection");
    expect(await disconnectClassroomAction()).toEqual({ error: null });
    expect(gateway.calls).toEqual([{ method: "revoke", args: [REFRESH] }]);
    expect(del).toHaveBeenCalledWith(U);
    expect(repoState.connections.has(U)).toBe(false);
    expect(revalidatePath).toHaveBeenCalledWith("/settings/classroom");
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard");
    expect(revalidatePath).toHaveBeenCalledWith("/planner");
    expect(calls[0]).toBe("requireStudent");
  });

  test("revoke runs before the delete", async () => {
    const order: string[] = [];
    gateway.revoke = async () => void order.push("revoke");
    const del = repo.deleteConnection.bind(repo);
    repo.deleteConnection = async (id) => (order.push("delete"), del(id));
    await disconnectClassroomAction();
    expect(order).toEqual(["revoke", "delete"]);
  });

  test("a revoke that throws still deletes", async () => {
    gateway.revoke = async () => {
      throw new GoogleError("UNAVAILABLE");
    };
    expect(await disconnectClassroomAction()).toEqual({ error: null });
    expect(repoState.connections.has(U)).toBe(false);
    expectCodeOnlyLogs();
  });

  test("an unreadable token skips the revoke and still deletes", async () => {
    repoState.connections.set(U, conn({ sealedToken: "v1.garbage" }));
    expect(await disconnectClassroomAction()).toEqual({ error: null });
    expect(gateway.calls).toEqual([]);
    expect(repoState.connections.has(U)).toBe(false);
    expectCodeOnlyLogs();
  });

  test("Google not configured: skips the revoke and still deletes", async () => {
    googleConfigured = false;
    expect(await disconnectClassroomAction()).toEqual({ error: null });
    expect(gateway.calls).toEqual([]);
    expect(repoState.connections.has(U)).toBe(false);
  });

  test("synced courses, items, assignments and tests stay", async () => {
    repoState.assignments.push({ id: "a1" } as never);
    repoState.tests.push({ id: "t1" } as never);
    await disconnectClassroomAction();
    expect(repoState.assignments).toHaveLength(1);
    expect(repoState.tests).toHaveLength(1);
  });

  test("a failing delete returns the generic error, logs a code only and does not revalidate", async () => {
    repo.deleteConnection = async () => {
      throw Object.assign(new Error(`db down for ${U}`), { code: "XX000" });
    };
    expect(await disconnectClassroomAction()).toEqual({ error: "Something went wrong. Please try again." });
    expect(revalidatePath).not.toHaveBeenCalled();
    expectCodeOnlyLogs();
  });

  test("signed out: throws the requireStudent redirect before any repo is created", async () => {
    requireStudent.mockImplementationOnce(async () => redirect("/login"));
    const err = await disconnectClassroomAction().catch((e: unknown) => e);
    expect(isRedirectError(err)).toBe(true);
    expect(calls).not.toContain("repo");
    expect(repoState.connections.has(U)).toBe(true);
  });
});

describe("syncNowAction", () => {
  test("syncs, parses this user's pending items, revalidates and reports synced", async () => {
    expect(await syncNowAction({ minAgeMs: 0 })).toEqual({ synced: true });
    expect(syncUser).toHaveBeenCalledTimes(1);
    const [deps, userId, tz, now] = syncUser.mock.calls[0];
    expect(deps).toMatchObject({ repo, gateway, tokenKey: KEY });
    expect([userId, tz, now]).toEqual([U, "America/Chicago", NOW]);
    expect(timeZoneOf).toHaveBeenCalledWith(U);
    expect(parsePendingItems).toHaveBeenCalledTimes(1);
    const [pdeps, opts] = parsePendingItems.mock.calls[0];
    expect(opts).toEqual({ limit: 10, userId: U });
    expect(pdeps).toMatchObject({
      repo,
      detector,
      model: "claude-haiku-5-5",
      budgetMicroUsd: 1_000_000,
      deadline: NOW.getTime() + 20_000,
    });
    expect(revalidatePath).toHaveBeenCalledWith("/planner");
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard");
    expect(calls[0]).toBe("requireStudent");
  });

  test("called twice inside 2 minutes syncs once", async () => {
    expect(await syncNowAction({ minAgeMs: 0 })).toEqual({ synced: true });
    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    expect(await syncNowAction({ minAgeMs: 0 })).toEqual({ synced: false, reason: "too_soon" });
    expect(syncUser).toHaveBeenCalledTimes(1);
  });

  test("minAgeMs is clamped to at least 2 minutes on the server", async () => {
    repoState.connections.set(U, conn({ lastSyncedAt: ago(90_000) }));
    expect(await syncNowAction({ minAgeMs: 1 })).toEqual({ synced: false, reason: "too_soon" });
    repoState.connections.set(U, conn({ lastSyncedAt: ago(3 * 60_000) }));
    expect(await syncNowAction({ minAgeMs: 1 })).toEqual({ synced: true });
  });

  test("a larger minAgeMs is honoured", async () => {
    repoState.connections.set(U, conn({ lastSyncedAt: ago(10 * 60_000) }));
    expect(await syncNowAction({ minAgeMs: 30 * 60_000 })).toEqual({ synced: false, reason: "too_soon" });
    expect(syncUser).not.toHaveBeenCalled();
  });

  test.each([[NaN], [-5], [1.5], ["600000"], [undefined]])("a bad minAgeMs (%s) falls back to 2 minutes without throwing", async (bad) => {
    repoState.connections.set(U, conn({ lastSyncedAt: ago(90_000) }));
    expect(await syncNowAction({ minAgeMs: bad as number })).toEqual({ synced: false, reason: "too_soon" });
    repoState.connections.set(U, conn({ lastSyncedAt: ago(3 * 60_000) }));
    expect(await syncNowAction({ minAgeMs: bad as number })).toEqual({ synced: true });
  });

  test("a missing opts object does not throw", async () => {
    expect(await syncNowAction(undefined as unknown as { minAgeMs: number })).toEqual({ synced: true });
  });

  test("Classroom not configured: returns synced false, reason not_configured, without creating the repo", async () => {
    googleConfigured = false;
    expect(await syncNowAction({ minAgeMs: 0 })).toEqual({ synced: false, reason: "not_configured" });
    expect(calls).toEqual(["requireStudent"]);
    expect(syncUser).not.toHaveBeenCalled();
  });

  test("parser not configured: syncs without parsing", async () => {
    parserConfigured = false;
    expect(await syncNowAction({ minAgeMs: 0 })).toEqual({ synced: true });
    expect(parsePendingItems).not.toHaveBeenCalled();
  });

  test.each([["needs_reconnect"], ["failed"], ["skipped"]])("a sync that ends %s reports synced false, reason failed", async (outcome) => {
    syncUser.mockResolvedValue(outcome);
    expect(await syncNowAction({ minAgeMs: 0 })).toEqual({ synced: false, reason: "failed" });
  });

  test("a sync that throws returns synced false, reason failed, and logs a code only", async () => {
    syncUser.mockRejectedValue(Object.assign(new Error(`boom ${REFRESH}`), { code: "XX000" }));
    expect(await syncNowAction({ minAgeMs: 0 })).toEqual({ synced: false, reason: "failed" });
    expect(errorLog).toHaveBeenCalled();
    expectCodeOnlyLogs();
  });

  test("a parse that throws still reports the sync and revalidates, logging a code only", async () => {
    parsePendingItems.mockRejectedValue(new Error(`model said ${REFRESH}`));
    expect(await syncNowAction({ minAgeMs: 0 })).toEqual({ synced: true });
    expect(revalidatePath).toHaveBeenCalledWith("/planner");
    expectCodeOnlyLogs();
  });

  test("signed out: throws the requireStudent redirect before any repo is created", async () => {
    requireStudent.mockImplementationOnce(async () => redirect("/login"));
    const err = await syncNowAction({ minAgeMs: 0 }).catch((e: unknown) => e);
    expect(isRedirectError(err)).toBe(true);
    expect(calls).not.toContain("repo");
    expect(syncUser).not.toHaveBeenCalled();
  });
});
