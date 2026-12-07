import { beforeEach, describe, expect, test, vi } from "vitest";
import type { ConnectionStatus } from "./types";

const classroomConfig = vi.fn();
vi.mock("./config", () => ({ classroomConfig: () => classroomConfig() }));
const getConnectionStatus = vi.fn();
const getConnection = vi.fn();
const getClassroomRepo = vi.fn(() => ({ getConnectionStatus, getConnection }));
vi.mock("./server", () => ({ getClassroomRepo: () => getClassroomRepo() }));

import { classroomStale, classroomState } from "./stale";

const NOW = new Date("2026-12-06T12:00:00.000Z");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();
const status = (o: Partial<ConnectionStatus>): ConnectionStatus => ({
  status: "active",
  lastSyncedAt: null,
  lastError: null,
  ...o,
});

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  classroomConfig.mockReset().mockReturnValue({ clientId: "id", clientSecret: "secret", tokenKey: Buffer.alloc(32) });
  getConnectionStatus.mockReset();
  getConnection.mockReset();
  getClassroomRepo.mockClear();
  errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
});

test("unconfigured: not stale, and the repo is never created", async () => {
  classroomConfig.mockReturnValue(null);
  expect(await classroomStale("user-1", NOW)).toBe(false);
  expect(getClassroomRepo).not.toHaveBeenCalled();
});

test("no connection is not stale", async () => {
  getConnectionStatus.mockResolvedValue(null);
  expect(await classroomStale("user-1", NOW)).toBe(false);
  expect(getConnectionStatus).toHaveBeenCalledWith("user-1");
});

test("active and never synced is stale", async () => {
  getConnectionStatus.mockResolvedValue(status({ lastSyncedAt: null }));
  expect(await classroomStale("user-1", NOW)).toBe(true);
});

test("active and synced over 30 minutes ago is stale; at or under 30 minutes is fresh", async () => {
  getConnectionStatus.mockResolvedValue(status({ lastSyncedAt: minutesAgo(31) }));
  expect(await classroomStale("user-1", NOW)).toBe(true);
  getConnectionStatus.mockResolvedValue(status({ lastSyncedAt: minutesAgo(30) }));
  expect(await classroomStale("user-1", NOW)).toBe(false);
  getConnectionStatus.mockResolvedValue(status({ lastSyncedAt: minutesAgo(5) }));
  expect(await classroomStale("user-1", NOW)).toBe(false);
});

test("needs_reconnect is never stale, however old the last sync", async () => {
  getConnectionStatus.mockResolvedValue(status({ status: "needs_reconnect", lastSyncedAt: null }));
  expect(await classroomStale("user-1", NOW)).toBe(false);
  getConnectionStatus.mockResolvedValue(status({ status: "needs_reconnect", lastSyncedAt: minutesAgo(600) }));
  expect(await classroomStale("user-1", NOW)).toBe(false);
});

test("uses the token-free status read, never getConnection", async () => {
  getConnectionStatus.mockResolvedValue(status({}));
  await classroomStale("user-1", NOW);
  expect(getConnection).not.toHaveBeenCalled();
});

test("a failed read is not stale and logs only the code", async () => {
  getConnectionStatus.mockRejectedValue(Object.assign(new Error("secret user-1"), { code: "XX000" }));
  expect(await classroomStale("user-1", NOW)).toBe(false);
  expect(errorLog.mock.calls).toEqual([["[classroom-stale]", "XX000"]]);
  expect(JSON.stringify(errorLog.mock.calls)).not.toContain("user-1");
});

describe("classroomState", () => {
  test("unconfigured: both false, and the repo is never created", async () => {
    classroomConfig.mockReturnValue(null);
    expect(await classroomState("user-1", NOW)).toEqual({ stale: false, needsReconnect: false });
    expect(getClassroomRepo).not.toHaveBeenCalled();
  });

  test("no connection: both false", async () => {
    getConnectionStatus.mockResolvedValue(null);
    expect(await classroomState("user-1", NOW)).toEqual({ stale: false, needsReconnect: false });
  });

  test("needs_reconnect: needsReconnect true and never stale", async () => {
    getConnectionStatus.mockResolvedValue(status({ status: "needs_reconnect", lastSyncedAt: minutesAgo(600), lastError: "INVALID_GRANT" }));
    expect(await classroomState("user-1", NOW)).toEqual({ stale: false, needsReconnect: true });
    getConnectionStatus.mockResolvedValue(status({ status: "needs_reconnect", lastSyncedAt: null }));
    expect(await classroomState("user-1", NOW)).toEqual({ stale: false, needsReconnect: true });
  });

  test("active: needsReconnect false; stale follows the 30-minute rule", async () => {
    getConnectionStatus.mockResolvedValue(status({ lastSyncedAt: null }));
    expect(await classroomState("user-1", NOW)).toEqual({ stale: true, needsReconnect: false });
    getConnectionStatus.mockResolvedValue(status({ lastSyncedAt: minutesAgo(31) }));
    expect(await classroomState("user-1", NOW)).toEqual({ stale: true, needsReconnect: false });
    getConnectionStatus.mockResolvedValue(status({ lastSyncedAt: minutesAgo(5), lastError: "UNAVAILABLE" }));
    expect(await classroomState("user-1", NOW)).toEqual({ stale: false, needsReconnect: false });
  });

  test("one token-free status read, never getConnection", async () => {
    getConnectionStatus.mockResolvedValue(status({ status: "needs_reconnect" }));
    await classroomState("user-1", NOW);
    expect(getConnectionStatus).toHaveBeenCalledTimes(1);
    expect(getConnectionStatus).toHaveBeenCalledWith("user-1");
    expect(getConnection).not.toHaveBeenCalled();
  });

  test("a failed read fails closed to both false and logs only the code", async () => {
    getConnectionStatus.mockRejectedValue(Object.assign(new Error("secret user-1"), { code: "XX000" }));
    expect(await classroomState("user-1", NOW)).toEqual({ stale: false, needsReconnect: false });
    expect(errorLog.mock.calls).toEqual([["[classroom-stale]", "XX000"]]);
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("user-1");
  });

  test("only booleans come back", async () => {
    getConnectionStatus.mockResolvedValue(status({ status: "needs_reconnect", lastError: "INVALID_GRANT" }));
    const state = await classroomState("user-1", NOW);
    expect(Object.keys(state).sort()).toEqual(["needsReconnect", "stale"]);
    expect(Object.values(state).every((v) => typeof v === "boolean")).toBe(true);
  });
});
