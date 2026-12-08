import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { syncUser } from "./sync";
import { contentHash } from "./text";
import { fakeClassroomGateway, fakeClassroomRepo, type FakeSeed } from "./test-fakes";
import { sealToken } from "./token-box";
import { GoogleError, type GItem } from "./types";

const U = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const NOW = new Date("2026-12-05T12:00:00.000Z");
const KEY = randomBytes(32);
const REFRESH = "refresh-secret-abc";
const ACCESS = "access-secret-xyz";
const CODE = /^[A-Za-z0-9_.-]{1,64}$/;

const work = (id: string, over: Partial<GItem> = {}): GItem => ({
  kind: "coursework",
  id,
  courseId: "c1",
  title: `Work ${id}`,
  body: `Body ${id}`,
  materials: [],
  postedAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
  due: { date: { year: 2026, month: 12, day: 10 }, time: { hours: 15, minutes: 30 } },
  ...over,
});
const ann = (id: string, over: Partial<GItem> = {}): GItem => ({
  kind: "announcement",
  id,
  courseId: "c1",
  title: `Note ${id}`,
  body: `Announcement ${id}`,
  materials: [],
  postedAt: "2026-12-02T09:00:00.000Z",
  updatedAt: "2026-12-02T09:00:00.000Z",
  ...over,
});

function seed(over: FakeSeed = {}): FakeSeed {
  return {
    accessToken: ACCESS,
    courses: [{ id: "c1", name: "Biology" }],
    coursework: { c1: [work("w1")] },
    announcements: { c1: [ann("a1"), ann("a2")] },
    submissions: { c1: [] },
    ...over,
  };
}

function setup(
  s: FakeSeed = seed(),
  opts: { sealedFor?: string; status?: "active" | "needs_reconnect"; connected?: boolean; lastSyncedAt?: string | null } = {},
) {
  const gateway = fakeClassroomGateway(s);
  const { repo, state } = fakeClassroomRepo();
  if (opts.connected !== false) {
    state.connections.set(U, {
      userId: U,
      sealedToken: sealToken(KEY, opts.sealedFor ?? U, REFRESH),
      scopes: [],
      status: opts.status ?? "active",
      lastSyncedAt: opts.lastSyncedAt ?? null,
      syncStartedAt: NOW.toISOString(),
      lastError: null,
    });
  }
  const log = vi.fn<(code: string) => void>();
  const spies = {
    failSync: vi.spyOn(repo, "failSync"),
    finishSync: vi.spyOn(repo, "finishSync"),
    releaseSync: vi.spyOn(repo, "releaseSync"),
    upsertItems: vi.spyOn(repo, "upsertItems"),
    upsertClassroomAssignments: vi.spyOn(repo, "upsertClassroomAssignments"),
    markTurnedIn: vi.spyOn(repo, "markTurnedIn"),
  };
  const deps = { repo, gateway, tokenKey: KEY, log };
  const run = (tz = "UTC", now = NOW) => syncUser(deps, U, tz, now);
  return { gateway, repo, state, log, spies, run };
}

const listCalls = (g: ReturnType<typeof fakeClassroomGateway>) => g.calls.filter((c) => c.method.startsWith("list"));

describe("syncUser", () => {
  it("stores courses, items and assignments, then finishes the sync", async () => {
    const t = setup();
    expect(await t.run()).toBe("synced");

    expect(t.gateway.calls[0]).toEqual({ method: "refreshAccessToken", args: [REFRESH] });
    expect(listCalls(t.gateway).length).toBeGreaterThan(0);
    expect(listCalls(t.gateway).every((c) => c.args[0] === ACCESS)).toBe(true);
    expect(t.state.courses).toEqual([expect.objectContaining({ userId: U, classroomId: "c1", name: "Biology", active: true })]);
    const courseId = t.state.courses[0].id;
    expect(t.state.items.map((i) => `${i.kind}:${i.classroomId}`).sort()).toEqual([
      "announcement:a1",
      "announcement:a2",
      "coursework:w1",
    ]);
    const w1 = t.state.items.find((i) => i.classroomId === "w1")!;
    expect(w1).toMatchObject({ courseId, title: "Work w1", body: "Body w1", dueAt: "2026-12-10T15:30:00.000Z" });
    expect(t.state.items.find((i) => i.classroomId === "a1")!.dueAt).toBeNull();
    expect(t.state.assignments).toEqual([
      expect.objectContaining({
        sourceItemId: w1.id,
        courseId,
        courseLabel: "Biology",
        title: "Work w1",
        dueAt: "2026-12-10T15:30:00.000Z",
        completedAt: null,
      }),
    ]);
    expect(t.spies.finishSync).toHaveBeenCalledWith(U, NOW);
    expect(t.spies.failSync).not.toHaveBeenCalled();
    expect(t.state.connections.get(U)).toMatchObject({ syncStartedAt: null, lastSyncedAt: NOW.toISOString(), lastError: null });
  });

  it("only keeps a link that points to Classroom", async () => {
    const t = setup(
      seed({
        coursework: {
          c1: [work("w1", { link: "https://classroom.google.com/c/x/a/y" }), work("w2", { link: "https://evil.example/" })],
        },
      }),
    );
    await t.run();
    expect(t.state.items.find((i) => i.classroomId === "w1")!.link).toBe("https://classroom.google.com/c/x/a/y");
    expect(t.state.items.find((i) => i.classroomId === "w2")!.link).toBeNull();
  });

  it("stores materials", async () => {
    const materials = [
      { title: "Lab sheet", link: "https://drive.google.com/x" },
      { title: "Old handout", link: null },
    ];
    const t = setup(seed({ coursework: { c1: [work("w1", { materials }), work("w2")] } }));
    await t.run();
    expect(t.state.items.find((i) => i.classroomId === "w1")!.materials).toEqual(materials);
    expect(t.state.items.find((i) => i.classroomId === "w2")!.materials).toEqual([]);
  });

  it("keeps only https material links, a title fallback and at most 20 in what it stores", async () => {
    const materials = [
      { title: "A", link: "http://insecure.example/" },
      { title: "  ", link: "https://ok.example/" },
      ...Array.from({ length: 25 }, (_, i) => ({ title: `M${i}`, link: null })),
    ];
    const t = setup(seed({ coursework: { c1: [work("w1", { materials })] } }));
    await t.run();
    const stored = t.state.items[0].materials;
    expect(stored).toHaveLength(20);
    expect(stored.slice(0, 2)).toEqual([
      { title: "A", link: null },
      { title: "Attachment", link: "https://ok.example/" },
    ]);
  });

  it("a materials change changes the hash and re-pends the item; no materials keeps the pre-materials hash", async () => {
    const s = seed({ coursework: { c1: [work("w1")] }, announcements: { c1: [] } });
    const t = setup(s);
    await t.run();
    const item = () => t.state.items.find((i) => i.classroomId === "w1")!;
    // Pinned: the hash an item without materials had before materials existed (so no mass re-parse on deploy).
    expect(item().contentHash).toBe(contentHash(["coursework", "Work w1", "Body w1", "2026-12-10 15:30"]));
    const before = item().contentHash;
    t.state.items[0].parseStatus = "done";

    s.coursework!.c1 = [work("w1", { materials: [{ title: "Lab sheet", link: "https://drive.google.com/x" }] })];
    await t.run();
    expect(item().contentHash).not.toBe(before);
    expect(item().parseStatus).toBe("pending");
    const withOne = item().contentHash;

    s.coursework!.c1 = [work("w1", { materials: [{ title: "Lab sheet", link: "https://drive.google.com/y" }] })];
    await t.run();
    expect(item().contentHash).not.toBe(withOne);
  });

  it("a second identical sync changes nothing; editing one announcement changes exactly that one", async () => {
    const s = seed();
    const t = setup(s);
    await t.run();
    const first = await t.spies.upsertItems.mock.results[0].value;
    expect([...first.values()].every((v: { changed: boolean }) => v.changed)).toBe(true);

    await t.run();
    const second = await t.spies.upsertItems.mock.results[1].value;
    expect([...second.values()].some((v: { changed: boolean }) => v.changed)).toBe(false);

    s.announcements = { c1: [ann("a1"), ann("a2", { body: "Edited: quiz on Friday" })] };
    await t.run();
    const third: Map<string, { changed: boolean }> = await t.spies.upsertItems.mock.results[2].value;
    expect([...third].filter(([, v]) => v.changed).map(([k]) => k)).toEqual(["announcement:a2"]);
  });

  it("stores old and undated coursework as items but makes no assignment for them", async () => {
    const t = setup(
      seed({
        coursework: {
          c1: [
            work("old", { due: { date: { year: 2026, month: 11, day: 15 }, time: { hours: 12, minutes: 0 } } }),
            work("undated", { due: undefined }),
            work("edge", { due: { date: { year: 2026, month: 11, day: 21 }, time: { hours: 12, minutes: 0 } } }),
          ],
        },
      }),
    );
    expect(await t.run()).toBe("synced");
    expect(t.state.items.map((i) => i.classroomId).sort()).toEqual(["a1", "a2", "edge", "old", "undated"]);
    expect(t.state.items.find((i) => i.classroomId === "undated")!.dueAt).toBeNull();
    const edge = t.state.items.find((i) => i.classroomId === "edge")!;
    // Exactly now - 14 days still counts.
    expect(t.state.assignments.map((a) => a.sourceItemId)).toEqual([edge.id]);
  });

  it("a due date without a time is 23:59 in the student's zone", async () => {
    const t = setup(seed({ coursework: { c1: [work("w1", { due: { date: { year: 2026, month: 12, day: 10 } } })] } }));
    await t.run("America/Los_Angeles");
    // 23:59 PST (UTC-8) on Dec 10 is 07:59 UTC on Dec 11.
    expect(t.state.items[0].dueAt).toBe("2026-12-11T07:59:00.000Z");
    expect(t.state.assignments[0].dueAt).toBe("2026-12-11T07:59:00.000Z");
  });

  it("an empty Google time ({}) is 00:00 UTC on that date", async () => {
    const t = setup(seed({ coursework: { c1: [work("w1", { due: { date: { year: 2026, month: 12, day: 10 }, time: {} } })] } }));
    await t.run("America/Los_Angeles");
    expect(t.state.items[0].dueAt).toBe("2026-12-10T00:00:00.000Z");
  });

  it("a Google time with missing fields reads them as zero (UTC)", async () => {
    const t = setup(seed({ coursework: { c1: [work("w1", { due: { date: { year: 2026, month: 12, day: 10 }, time: { hours: 9 } } })] } }));
    await t.run("America/Los_Angeles");
    expect(t.state.items[0].dueAt).toBe("2026-12-10T09:00:00.000Z");
  });

  it("an invalid zone falls back to UTC", async () => {
    const t = setup(seed({ coursework: { c1: [work("w1", { due: { date: { year: 2026, month: 12, day: 10 } } })] } }));
    await t.run("Not/AZone");
    expect(t.state.items[0].dueAt).toBe("2026-12-10T23:59:00.000Z");
  });

  it("the content hash covers the due date", async () => {
    const s = seed();
    const t = setup(s);
    await t.run();
    s.coursework = { c1: [work("w1", { due: { date: { year: 2026, month: 12, day: 11 }, time: { hours: 15, minutes: 30 } } })] };
    await t.run();
    const second: Map<string, { changed: boolean }> = await t.spies.upsertItems.mock.results[1].value;
    expect([...second].filter(([, v]) => v.changed).map(([k]) => k)).toEqual(["coursework:w1"]);
  });

  it("a time zone change keeps an untimed item unchanged (the hash covers Google's raw due, not the resolved one)", async () => {
    const t = setup(seed({ coursework: { c1: [work("w1", { due: { date: { year: 2026, month: 12, day: 10 } } })] } }));
    await t.run("America/Los_Angeles");
    await t.run("Europe/Berlin");
    const second: Map<string, { changed: boolean }> = await t.spies.upsertItems.mock.results[1].value;
    expect(second.get("coursework:w1")?.changed).toBe(false);
    // The stored due still follows the student's current zone (23:59 CET = 22:59 UTC).
    expect(t.state.items[0].dueAt).toBe("2026-12-10T22:59:00.000Z");
  });

  it("the content hash still distinguishes a due time from no due time", async () => {
    const s = seed({ coursework: { c1: [work("w1", { due: { date: { year: 2026, month: 12, day: 10 } } })] } });
    const t = setup(s);
    await t.run();
    s.coursework = { c1: [work("w1", { due: { date: { year: 2026, month: 12, day: 10 }, time: {} } })] };
    await t.run();
    const second: Map<string, { changed: boolean }> = await t.spies.upsertItems.mock.results[1].value;
    expect(second.get("coursework:w1")?.changed).toBe(true);
  });

  it("INVALID_GRANT gives needs_reconnect with no course calls", async () => {
    const t = setup();
    t.gateway.failWith("refreshAccessToken", new GoogleError("INVALID_GRANT"));
    expect(await t.run()).toBe("needs_reconnect");
    expect(t.spies.failSync).toHaveBeenCalledWith(U, "INVALID_GRANT", true);
    expect(listCalls(t.gateway)).toEqual([]);
    expect(t.spies.finishSync).not.toHaveBeenCalled();
    expect(t.state.connections.get(U)!.status).toBe("needs_reconnect");
  });

  it("UNAUTHORIZED on refresh gives needs_reconnect", async () => {
    const t = setup();
    t.gateway.failWith("refreshAccessToken", new GoogleError("UNAUTHORIZED"));
    expect(await t.run()).toBe("needs_reconnect");
    expect(t.spies.failSync).toHaveBeenCalledWith(U, "UNAUTHORIZED", true);
  });

  it("a token sealed for another user gives needs_reconnect without calling Google", async () => {
    const t = setup(seed(), { sealedFor: OTHER });
    expect(await t.run()).toBe("needs_reconnect");
    expect(t.spies.failSync).toHaveBeenCalledWith(U, "TOKEN_UNREADABLE", true);
    expect(t.gateway.calls).toEqual([]);
  });

  it("skips when there is no connection or it is not active", async () => {
    const none = setup(seed(), { connected: false });
    expect(await none.run()).toBe("skipped");
    expect(none.gateway.calls).toEqual([]);

    const inactive = setup(seed(), { status: "needs_reconnect" });
    expect(await inactive.run()).toBe("skipped");
    expect(inactive.gateway.calls).toEqual([]);
    expect(inactive.spies.failSync).not.toHaveBeenCalled();
    expect(inactive.spies.finishSync).not.toHaveBeenCalled();
  });

  it("FORBIDDEN on announcements skips that list and still syncs the coursework", async () => {
    const t = setup();
    t.gateway.failWith("listAnnouncements", new GoogleError("FORBIDDEN"), "c1");
    expect(await t.run()).toBe("synced");
    expect(t.state.items.map((i) => `${i.kind}:${i.classroomId}`)).toEqual(["coursework:w1"]);
    expect(t.state.assignments).toHaveLength(1);
    expect(t.spies.finishSync).toHaveBeenCalled();
  });

  it("FORBIDDEN on one course's coursework keeps the other course", async () => {
    const t = setup(
      seed({
        courses: [
          { id: "c1", name: "Biology" },
          { id: "c2", name: "Chemistry" },
        ],
        coursework: { c1: [work("w1")], c2: [work("w2", { courseId: "c2" })] },
        announcements: {},
      }),
    );
    t.gateway.failWith("listCourseWork", new GoogleError("FORBIDDEN"), "c1");
    expect(await t.run()).toBe("synced");
    expect(t.state.items.map((i) => i.classroomId)).toEqual(["w2"]);
    expect(t.state.assignments[0]).toMatchObject({ courseLabel: "Chemistry" });
  });

  it.each(["RATE_LIMITED", "UNAVAILABLE"] as const)("%s gives failed and keeps the lease as back-off", async (code) => {
    const t = setup();
    t.gateway.failWith("listAnnouncements", new GoogleError(code), "c1");
    expect(await t.run()).toBe("failed");
    expect(t.spies.failSync).toHaveBeenCalledWith(U, code, false);
    expect(t.spies.releaseSync).not.toHaveBeenCalled();
    expect(t.spies.finishSync).not.toHaveBeenCalled();
    expect(t.state.connections.get(U)).toMatchObject({ status: "active", lastError: code, syncStartedAt: NOW.toISOString() });
  });

  it.each(["UNAUTHORIZED", "INVALID_GRANT"] as const)("%s on one course's coursework gives needs_reconnect", async (code) => {
    const t = setup(
      seed({
        courses: [
          { id: "c1", name: "Biology" },
          { id: "c2", name: "Chemistry" },
        ],
        coursework: { c1: [work("w1")], c2: [work("w2", { courseId: "c2" })] },
      }),
    );
    t.gateway.failWith("listCourseWork", new GoogleError(code), "c2");
    expect(await t.run()).toBe("needs_reconnect");
    expect(t.spies.failSync).toHaveBeenCalledWith(U, code, true);
    expect(t.spies.finishSync).not.toHaveBeenCalled();
    expect(t.state.connections.get(U)!.status).toBe("needs_reconnect");
  });

  it("FORBIDDEN on the account-level course list gives needs_reconnect", async () => {
    const t = setup();
    t.gateway.failWith("listActiveCourses", new GoogleError("FORBIDDEN"));
    expect(await t.run()).toBe("needs_reconnect");
    expect(t.spies.failSync).toHaveBeenCalledWith(U, "FORBIDDEN", true);
    expect(t.spies.finishSync).not.toHaveBeenCalled();
  });

  it("a per-course FORBIDDEN on announcements still only skips that list", async () => {
    const t = setup();
    t.gateway.failWith("listAnnouncements", new GoogleError("FORBIDDEN"), "c1");
    expect(await t.run()).toBe("synced");
    expect(t.spies.failSync).not.toHaveBeenCalled();
    expect(t.state.connections.get(U)!.status).toBe("active");
  });

  it("RATE_LIMITED on refresh gives failed, not needs_reconnect", async () => {
    const t = setup();
    t.gateway.failWith("refreshAccessToken", new GoogleError("RATE_LIMITED"));
    expect(await t.run()).toBe("failed");
    expect(t.spies.failSync).toHaveBeenCalledWith(U, "RATE_LIMITED", false);
  });

  it("BAD_RESPONSE gives failed with its code", async () => {
    const t = setup();
    t.gateway.failWith("listActiveCourses", new GoogleError("BAD_RESPONSE"));
    expect(await t.run()).toBe("failed");
    expect(t.spies.failSync).toHaveBeenCalledWith(U, "BAD_RESPONSE", false);
  });

  it("a repo throw gives failed with its code, or SYNC_FAILED", async () => {
    const coded = setup();
    coded.spies.upsertItems.mockRejectedValueOnce(Object.assign(new Error("boom with Secret Title"), { code: "23503" }));
    expect(await coded.run()).toBe("failed");
    expect(coded.spies.failSync).toHaveBeenCalledWith(U, "23503", false);

    const bare = setup();
    bare.spies.upsertClassroomAssignments.mockRejectedValueOnce(new Error("no code here"));
    expect(await bare.run()).toBe("failed");
    expect(bare.spies.failSync).toHaveBeenCalledWith(U, "SYNC_FAILED", false);
    expect(bare.spies.finishSync).not.toHaveBeenCalled();
  });

  it("a failing failSync still returns failed", async () => {
    const t = setup();
    t.gateway.failWith("listActiveCourses", new GoogleError("UNAVAILABLE"));
    t.spies.failSync.mockRejectedValueOnce(new Error("db down"));
    expect(await t.run()).toBe("failed");
  });

  it("TURNED_IN and RETURNED submissions are marked at their time, after the assignments exist", async () => {
    const t = setup(
      seed({
        coursework: { c1: [work("w1"), work("w2"), work("w3"), work("undated", { due: undefined })] },
        submissions: {
          c1: [
            { courseWorkId: "w1", state: "TURNED_IN", updatedAt: "2026-12-03T10:00:00.000Z" },
            { courseWorkId: "w2", state: "RETURNED", updatedAt: "2026-12-04T10:00:00.000Z" },
            { courseWorkId: "w3", state: "CREATED", updatedAt: "2026-12-04T11:00:00.000Z" },
            { courseWorkId: "undated", state: "TURNED_IN", updatedAt: "2026-12-04T12:00:00.000Z" },
            { courseWorkId: "unknown", state: "TURNED_IN", updatedAt: "2026-12-04T13:00:00.000Z" },
          ],
        },
      }),
    );
    expect(await t.run()).toBe("synced");
    const id = (cid: string) => t.state.items.find((i) => i.kind === "coursework" && i.classroomId === cid)!.id;
    expect(t.spies.markTurnedIn).toHaveBeenCalledWith(U, [
      { sourceItemId: id("w1"), turnedInAt: "2026-12-03T10:00:00.000Z" },
      { sourceItemId: id("w2"), turnedInAt: "2026-12-04T10:00:00.000Z" },
      { sourceItemId: id("undated"), turnedInAt: "2026-12-04T12:00:00.000Z" },
    ]);
    expect(t.spies.upsertClassroomAssignments.mock.invocationCallOrder[0]).toBeLessThan(
      t.spies.markTurnedIn.mock.invocationCallOrder[0],
    );
    const byItem = (cid: string) => t.state.assignments.find((a) => a.sourceItemId === id(cid))!;
    expect(byItem("w1").completedAt).toBe("2026-12-03T10:00:00.000Z");
    expect(byItem("w2").completedAt).toBe("2026-12-04T10:00:00.000Z");
    expect(byItem("w3").completedAt).toBeNull();
  });

  it("a student-checked assignment keeps its own completed_at", async () => {
    const s = seed({ submissions: { c1: [] } });
    const t = setup(s);
    await t.run();
    t.state.assignments[0].completedAt = "2026-12-02T08:00:00.000Z";
    s.submissions = { c1: [{ courseWorkId: "w1", state: "TURNED_IN", updatedAt: "2026-12-04T10:00:00.000Z" }] };
    expect(await t.run()).toBe("synced");
    expect(t.spies.markTurnedIn).toHaveBeenLastCalledWith(U, [
      { sourceItemId: t.state.assignments[0].sourceItemId, turnedInAt: "2026-12-04T10:00:00.000Z" },
    ]);
    expect(t.state.assignments[0].completedAt).toBe("2026-12-02T08:00:00.000Z");
  });

  it("cleans course names, labels and titles, with fallbacks", async () => {
    const t = setup(
      seed({
        courses: [
          { id: "c1", name: "Bio\u202Elogy\n101" },
          { id: "c2", name: "\u202E\u2066 " },
        ],
        coursework: {
          c1: [work("w1", { title: "Es\u202Esay\tone\r\nlines", body: "Line 1\nLine\u202E 2" })],
          c2: [work("w2", { courseId: "c2", title: "\u2066\u2069" })],
        },
        announcements: {},
      }),
    );
    expect(await t.run()).toBe("synced");
    const c1 = t.state.courses.find((c) => c.classroomId === "c1")!;
    const c2 = t.state.courses.find((c) => c.classroomId === "c2")!;
    expect(c1.name).toBe("Bio logy 101");
    expect(c2.name).toBe("Untitled course");
    const w1 = t.state.items.find((i) => i.classroomId === "w1")!;
    expect(w1.title).toBe("Es say one lines");
    expect(w1.body).toBe("Line 1\nLine  2");
    const a1 = t.state.assignments.find((a) => a.sourceItemId === w1.id)!;
    expect(a1).toMatchObject({ title: "Es say one lines", courseLabel: "Bio logy 101" });
    const a2 = t.state.assignments.find((a) => a.courseId === c2.id)!;
    expect(a2).toMatchObject({ title: "Untitled assignment", courseLabel: "Untitled course" });
    for (const s of [c1.name, w1.title, a1.title, a1.courseLabel]) expect(s).not.toMatch(/[\u202A-\u202E\u2066-\u2069\u200E\u200F]/);
  });

  it("clamps item titles to 300, bodies to 8000, assignment titles to 200 and labels to 80", async () => {
    const t = setup(
      seed({
        courses: [{ id: "c1", name: "C".repeat(400) }],
        coursework: { c1: [work("w1", { title: "T".repeat(400), body: "B".repeat(9000) })] },
        announcements: {},
      }),
    );
    await t.run();
    expect(t.state.courses[0].name).toHaveLength(300);
    expect(t.state.items[0].title).toHaveLength(300);
    expect(t.state.items[0].body).toHaveLength(8000);
    expect(t.state.assignments[0].title).toHaveLength(200);
    expect(t.state.assignments[0].courseLabel).toHaveLength(80);
  });

  it("logs only codes, never tokens, titles or bodies", async () => {
    const runs: Array<(t: ReturnType<typeof setup>) => void> = [
      (t) => t.gateway.failWith("refreshAccessToken", new GoogleError("INVALID_GRANT")),
      (t) => t.gateway.failWith("listAnnouncements", new GoogleError("FORBIDDEN"), "c1"),
      (t) => t.gateway.failWith("listCourseWork", new GoogleError("RATE_LIMITED"), "c1"),
      (t) => t.spies.upsertItems.mockRejectedValueOnce(new Error(`leak ${REFRESH} Work w1`)),
      (t) => {
        t.gateway.failWith("listActiveCourses", new GoogleError("UNAVAILABLE"));
        t.spies.failSync.mockRejectedValueOnce(Object.assign(new Error(ACCESS), { code: ACCESS + " Body w1" }));
      },
    ];
    let logged = 0;
    for (const arrange of runs) {
      const t = setup();
      arrange(t);
      await t.run();
      for (const [arg] of t.log.mock.calls) {
        expect(arg).toMatch(CODE);
        for (const secret of [REFRESH, ACCESS, "Work", "Body", "Note", "Biology"]) expect(arg).not.toContain(secret);
      }
      logged += t.log.mock.calls.length;
    }
    expect(logged).toBeGreaterThan(0);
  });
});

describe("syncUser first-sync coursework window", () => {
  const twoCourses = () => seed({ courses: [{ id: "c1", name: "Biology" }, { id: "c2", name: "History" }] });

  it("the first sync asks every course for older coursework due from 14 days ago", async () => {
    const t = setup(twoCourses());
    expect(await t.run()).toBe("synced");
    const from = new Date(NOW.getTime() - 14 * 86_400_000);
    const cw = t.gateway.calls.filter((c) => c.method === "listCourseWork");
    expect(cw).toEqual([
      { method: "listCourseWork", args: [ACCESS, "c1", { keepOlderDueFrom: from }] },
      { method: "listCourseWork", args: [ACCESS, "c2", { keepOlderDueFrom: from }] },
    ]);
    // Announcements are unchanged.
    expect(t.gateway.calls.filter((c) => c.method === "listAnnouncements").every((c) => c.args.length === 2)).toBe(true);
  });

  it("a later sync does not pass the option", async () => {
    const t = setup(twoCourses(), { lastSyncedAt: "2026-12-05T11:00:00.000Z" });
    expect(await t.run()).toBe("synced");
    const cw = t.gateway.calls.filter((c) => c.method === "listCourseWork");
    expect(cw).toEqual([
      { method: "listCourseWork", args: [ACCESS, "c1"] },
      { method: "listCourseWork", args: [ACCESS, "c2"] },
    ]);
  });
});
