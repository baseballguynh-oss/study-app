import { beforeEach, expect, test, vi } from "vitest";
import type { ConnectionStatus } from "./types";

const classroomConfig = vi.fn();
vi.mock("./config", () => ({ classroomConfig: () => classroomConfig() }));
const getConnectionStatus = vi.fn();
const getConnection = vi.fn();
const getClassroomRepo = vi.fn(() => ({ getConnectionStatus, getConnection }));
vi.mock("./server", () => ({ getClassroomRepo: () => getClassroomRepo() }));

import { classroomStale } from "./stale";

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
