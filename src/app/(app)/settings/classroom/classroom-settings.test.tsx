import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fakeClassroomRepo, type FakeConnection } from "@/lib/classroom/test-fakes";
import type { ClassroomRepo } from "@/lib/classroom/types";

const U = "00000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-06T12:00:00.000Z");
const SEALED = "v1.SEALED-TOKEN-iv.tag.ct";

const calls: string[] = [];
let repo: ClassroomRepo;
let configured = true;
const requireStudent = vi.fn(async () => {
  calls.push("requireStudent");
  return U;
});
vi.mock("@/lib/auth/page-access", () => ({ requireStudent: () => requireStudent() }));
vi.mock("@/lib/classroom/config", () => ({
  classroomConfig: () => (configured ? { clientId: "id", clientSecret: "secret", tokenKey: Buffer.alloc(32) } : null),
}));
vi.mock("@/lib/classroom/server", () => ({
  getClassroomRepo: () => {
    calls.push("repo");
    return repo;
  },
}));
const actions = vi.hoisted(() => ({ syncNowAction: async () => ({ synced: false }), disconnectClassroomAction: async () => ({ error: null }) }));
vi.mock("./actions", () => actions);

import { ClassroomAutoSync } from "../../classroom-auto-sync";
import { ClassroomSettings } from "./classroom-settings";
import { ConnectionPanel, type ConnectionPanelProps } from "./connection-panel";

const conn = (over: Partial<FakeConnection> = {}): FakeConnection => ({
  userId: U,
  sealedToken: SEALED,
  scopes: ["s"],
  status: "active",
  lastSyncedAt: new Date(NOW.getTime() - 5 * 60_000).toISOString(),
  syncStartedAt: null,
  lastError: null,
  ...over,
});

async function rendered(params: Record<string, string | string[] | undefined> = {}): Promise<ReactElement[]> {
  const el = (await ClassroomSettings({ searchParams: Promise.resolve(params) })) as ReactElement<{ children: ReactElement[] }>;
  return [el.props.children].flat();
}
async function panelProps(params: Record<string, string | string[] | undefined> = {}): Promise<ConnectionPanelProps> {
  const panel = (await rendered(params)).find((e) => e.type === ConnectionPanel) as ReactElement<ConnectionPanelProps>;
  return panel.props;
}
async function autoSyncProps(): Promise<{ stale: boolean }> {
  const els = (await rendered()).filter((e) => e.type === ClassroomAutoSync) as ReactElement<{ stale: boolean }>[];
  expect(els).toHaveLength(1);
  return els[0].props;
}

beforeEach(() => {
  calls.length = 0;
  configured = true;
  repo = fakeClassroomRepo({ connections: new Map([[U, conn()]]) }).repo;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

test("the panel gets only plain status props: no token, scopes or user id cross to the client", async () => {
  const props = await panelProps();
  expect(Object.keys(props).sort()).toEqual(["disconnect", "firstSyncFailing", "lastSynced", "notice", "state", "syncNow", "welcome"]);
  expect(props).toMatchObject({ state: "connected", lastSynced: "5 minutes ago", firstSyncFailing: false, notice: null, welcome: false });
  expect(props.syncNow).toBe(actions.syncNowAction);
  expect(props.disconnect).toBe(actions.disconnectClassroomAction);
  const json = JSON.stringify(props);
  expect(json).not.toContain("SEALED");
  expect(json).not.toMatch(/token|scopes/i);
  expect(json).not.toContain(U);
});

test("the page never reads the token-bearing connection", async () => {
  const getConnection = vi.spyOn(repo, "getConnection");
  await panelProps();
  expect(getConnection).not.toHaveBeenCalled();
});

test("requireStudent runs before the service-role repo is created", async () => {
  await panelProps();
  expect(calls).toEqual(["requireStudent", "repo"]);
});

test("not configured: no repo is created", async () => {
  configured = false;
  expect(await panelProps()).toMatchObject({ state: "not_configured", lastSynced: null });
  expect(calls).toEqual(["requireStudent"]);
});

test("no connection reads as not connected", async () => {
  repo = fakeClassroomRepo().repo;
  expect(await panelProps()).toMatchObject({ state: "not_connected", lastSynced: null });
});

test("needs_reconnect and a never-synced connection map to their states", async () => {
  repo = fakeClassroomRepo({ connections: new Map([[U, conn({ status: "needs_reconnect", lastError: "INVALID_GRANT" })]]) }).repo;
  expect(await panelProps()).toMatchObject({ state: "needs_reconnect" });
  repo = fakeClassroomRepo({ connections: new Map([[U, conn({ lastSyncedAt: null })]]) }).repo;
  expect(await panelProps()).toMatchObject({ state: "connected", lastSynced: null });
});

test("a never-synced connection with a last error passes only firstSyncFailing true, never the error text", async () => {
  repo = fakeClassroomRepo({ connections: new Map([[U, conn({ lastSyncedAt: null, lastError: "SECRET_ERR_CODE" })]]) }).repo;
  const props = await panelProps();
  expect(props).toMatchObject({ state: "connected", lastSynced: null, firstSyncFailing: true });
  expect(JSON.stringify(props)).not.toContain("SECRET_ERR_CODE");
});

test.each([
  ["never synced, no error", { lastSyncedAt: null, lastError: null }],
  ["synced before, with an error", { lastError: "UNAVAILABLE" }],
  ["needs reconnect, never synced, with an error", { status: "needs_reconnect" as const, lastSyncedAt: null, lastError: "INVALID_GRANT" }],
])("firstSyncFailing is false when %s", async (_, over) => {
  repo = fakeClassroomRepo({ connections: new Map([[U, conn(over)]]) }).repo;
  expect((await panelProps()).firstSyncFailing).toBe(false);
});

test("firstSyncFailing is false when not configured or not connected", async () => {
  repo = fakeClassroomRepo().repo;
  expect((await panelProps()).firstSyncFailing).toBe(false);
  configured = false;
  expect((await panelProps()).firstSyncFailing).toBe(false);
});

test.each([
  ["connected", "connected"],
  ["denied", "denied"],
  ["missing_scopes", "missing_scopes"],
  ["error", "error"],
  ["unavailable", "error"],
  ["something-else", null],
] as const)("?status=%s maps to notice %s", async (status, notice) => {
  expect((await panelProps({ status })).notice).toBe(notice);
});

test("a repeated status param is ignored", async () => {
  expect((await panelProps({ status: ["denied", "error"] })).notice).toBeNull();
});

test("welcome is on only for ?welcome=1", async () => {
  expect((await panelProps({ welcome: "1" })).welcome).toBe(true);
  expect((await panelProps({ welcome: "true" })).welcome).toBe(false);
  expect((await panelProps()).welcome).toBe(false);
});

test("a connected, never-synced connection starts the first sync from the page; only a boolean crosses", async () => {
  repo = fakeClassroomRepo({ connections: new Map([[U, conn({ lastSyncedAt: null })]]) }).repo;
  const props = await autoSyncProps();
  expect(props).toEqual({ stale: true });
});

test.each([
  ["synced before", () => fakeClassroomRepo({ connections: new Map([[U, conn()]]) }).repo],
  ["needs reconnect", () => fakeClassroomRepo({ connections: new Map([[U, conn({ status: "needs_reconnect", lastSyncedAt: null })]]) }).repo],
  ["not connected", () => fakeClassroomRepo().repo],
])("no first sync from the page when %s", async (_, make) => {
  repo = make();
  expect(await autoSyncProps()).toEqual({ stale: false });
});

test("no first sync from the page when Classroom is not configured", async () => {
  configured = false;
  expect(await autoSyncProps()).toEqual({ stale: false });
});
