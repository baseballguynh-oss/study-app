import { describe, expect, it } from "vitest";
import { fakeClassroomGateway, fakeClassroomRepo, fakeTestDetector } from "./test-fakes";
import { DetectorError, GoogleError, type ItemUpsert } from "./types";

describe("fakeClassroomGateway", () => {
  it("serves seeded data, records calls and fails per course", async () => {
    const fake = fakeClassroomGateway({
      courses: [{ id: "c1", name: "A" }],
      submissions: { c1: [{ courseWorkId: "w", state: "NEW", updatedAt: "2026-12-01T00:00:00Z" }] },
    });
    fake.failWith("listAnnouncements", new GoogleError("FORBIDDEN"), "c2");
    expect(await fake.listActiveCourses("t")).toHaveLength(1);
    expect(await fake.listMySubmissions("t", "c1")).toHaveLength(1);
    expect(await fake.listAnnouncements("t", "c1")).toEqual([]);
    await expect(fake.listAnnouncements("t", "c2")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fake.calls.map((c) => c.method)).toEqual([
      "listActiveCourses",
      "listMySubmissions",
      "listAnnouncements",
      "listAnnouncements",
    ]);
  });

  it("records listCourseWork options only when given", async () => {
    const fake = fakeClassroomGateway();
    const from = new Date("2026-11-21T12:00:00Z");
    await fake.listCourseWork("t", "c1");
    await fake.listCourseWork("t", "c1", { keepOlderDueFrom: from });
    expect(fake.calls).toEqual([
      { method: "listCourseWork", args: ["t", "c1"] },
      { method: "listCourseWork", args: ["t", "c1", { keepOlderDueFrom: from }] },
    ]);
  });
});

describe("fakeClassroomRepo", () => {
  const U = "00000000-0000-4000-8000-000000000001";
  const V = "00000000-0000-4000-8000-000000000002";
  const NOW = new Date("2026-12-05T12:00:00.000Z");
  const later = (m: number) => new Date(NOW.getTime() + m * 60_000);
  const item = (courseId: string, over: Partial<ItemUpsert> = {}): ItemUpsert => ({
    kind: "coursework",
    classroomId: "w1",
    courseId,
    title: "Essay",
    body: "",
    dueAt: "2026-12-10T23:59:00.000Z",
    postedAt: "2026-12-01T09:00:00.000Z",
    link: null,
    materials: [],
    contentHash: "h1",
    ...over,
  });

  it("connections and the sync lease follow the database rules", async () => {
    const { repo, state } = fakeClassroomRepo();
    await repo.saveConnection(U, "sealed", ["s"]);
    expect(await repo.getConnection(U)).toEqual({ userId: U, sealedToken: "sealed", scopes: ["s"], status: "active", lastSyncedAt: null });
    expect(await repo.claimSyncBatch(5, NOW)).toEqual([U]);
    expect(await repo.claimUserSync(U, 0, NOW)).toBe(false);
    await repo.failSync(U, "RATE_LIMITED", false);
    expect(state.connections.get(U)).toMatchObject({ lastError: "RATE_LIMITED", syncStartedAt: NOW.toISOString() });
    expect(await repo.claimUserSync(U, 0, later(1))).toBe(false);
    await repo.releaseSync(U);
    expect(await repo.claimUserSync(U, 0, later(2))).toBe(true);
    await repo.finishSync(U, later(3));
    expect(state.connections.get(U)).toMatchObject({ lastError: null, syncStartedAt: null, lastSyncedAt: later(3).toISOString() });
    expect(await repo.claimSyncBatch(5, later(4))).toEqual([]); // not due
    expect(await repo.claimUserSync(U, 60_000, later(5))).toBe(true);
    await repo.failSync(U, "INVALID_GRANT", true);
    expect((await repo.getConnection(U))?.status).toBe("needs_reconnect");
    expect(await repo.getConnectionStatus(U)).toEqual({
      status: "needs_reconnect",
      lastSyncedAt: later(3).toISOString(),
      lastError: "INVALID_GRANT",
    });
    expect(await repo.claimSyncBatch(5, later(10_000))).toEqual([]); // inactive
    await repo.saveConnection(U, "sealed2", ["s"]); // reconnect clears the error and the back-off lease
    expect(state.connections.get(U)).toMatchObject({ status: "active", lastError: null, syncStartedAt: null });
    expect(await repo.claimUserSync(U, 0, later(6))).toBe(true);
    await repo.deleteConnection(U);
    expect(await repo.getConnection(U)).toBeNull();
    expect(await repo.getConnectionStatus(U)).toBeNull();
  });

  it("courses deactivate when missing; items flag changed only when new or rehashed", async () => {
    const { repo, state } = fakeClassroomRepo();
    const first = await repo.upsertCourses(U, [{ id: "g1", name: "Bio" }, { id: "g2", name: "Chem" }]);
    await repo.upsertCourses(V, [{ id: "g1", name: "Theirs" }]);
    await repo.upsertCourses(U, [{ id: "g2", name: "Chemistry" }]);
    expect(state.courses.filter((c) => c.userId === U).map((c) => [c.classroomId, c.name, c.active])).toEqual([
      ["g1", "Bio", false],
      ["g2", "Chemistry", true],
    ]);
    await repo.upsertCourses(U, []);
    expect(state.courses.filter((c) => c.active).map((c) => c.userId)).toEqual([V]);
    const c = first.get("g1")!.id;
    expect((await repo.upsertCourses(U, [{ id: "g1", name: "Bio" }])).get("g1")?.id).toBe(c);

    const id = (await repo.upsertItems(U, [item(c)])).get("coursework:w1")!;
    expect(id.changed).toBe(true);
    Object.assign(state.items.find((i) => i.id === id.id)!, { parseStatus: "done", parseAttempts: 2 });
    expect((await repo.upsertItems(U, [item(c, { title: "x" })])).get("coursework:w1")).toEqual({ id: id.id, changed: false });
    expect(state.items[0]).toMatchObject({ parseStatus: "done", parseAttempts: 2, title: "x" });
    expect((await repo.upsertItems(U, [item(c, { contentHash: "h2" })])).get("coursework:w1")).toEqual({ id: id.id, changed: true });
    expect(state.items[0]).toMatchObject({ parseStatus: "pending", parseAttempts: 0, parseStartedAt: null });

    const theirs = state.courses.find((x) => x.userId === V)!.id;
    await expect(repo.upsertItems(U, [item(theirs, { classroomId: "w2" })])).rejects.toMatchObject({ code: "23503" });
  });

  it("assignments keep completed state and hidden rows untouched; markTurnedIn completes once; detected tests stay put once confirmed", async () => {
    const { repo, state } = fakeClassroomRepo();
    const c = (await repo.upsertCourses(U, [{ id: "g1", name: "Bio" }])).get("g1")!.id;
    const ids = await repo.upsertItems(U, [item(c), item(c, { classroomId: "w2" }), item(c, { classroomId: "w3" })]);
    const itemId = ids.get("coursework:w1")!.id;
    const row = { sourceItemId: itemId, courseId: c, courseLabel: "Bio", title: "Essay", dueAt: "2026-12-10T23:59:00.000Z" };
    await repo.upsertClassroomAssignments(U, [row]);
    await repo.upsertClassroomAssignments(V, [row]); // not V's item: skipped
    expect(state.assignments).toHaveLength(1);
    await repo.markTurnedIn(U, [{ sourceItemId: itemId, turnedInAt: "2026-12-04T08:00:00.000Z" }]);
    expect(state.assignments[0]).toMatchObject({ source: "classroom", completedAt: "2026-12-04T08:00:00.000Z" });
    state.assignments[0].completedAt = null; // the student unchecks "done"
    await repo.markTurnedIn(U, [{ sourceItemId: itemId, turnedInAt: "2026-12-05T08:00:00.000Z" }]);
    await repo.upsertClassroomAssignments(U, [{ ...row, title: "Essay v2" }]);
    expect(state.assignments[0]).toMatchObject({ title: "Essay v2", completedAt: null });

    // A hidden assignment: the upsert does not change it and markTurnedIn neither completes it nor marks its item.
    const w2 = ids.get("coursework:w2")!.id;
    await repo.upsertClassroomAssignments(U, [{ ...row, sourceItemId: w2 }]);
    const hidden = state.assignments.find((a) => a.sourceItemId === w2)!;
    hidden.hiddenAt = "2026-12-05T00:00:00.000Z";
    await repo.upsertClassroomAssignments(U, [{ ...row, sourceItemId: w2, title: "Changed" }]);
    await repo.markTurnedIn(U, [{ sourceItemId: w2, turnedInAt: "2026-12-05T08:00:00.000Z" }]);
    expect(hidden).toMatchObject({ title: "Essay", completedAt: null });
    expect(state.items.find((i) => i.id === w2)?.turnedInAt).toBeNull();

    // No assignment yet: the item stays unmarked, so the assignment a later sync creates is completed.
    const w3 = ids.get("coursework:w3")!.id;
    await repo.markTurnedIn(U, [{ sourceItemId: w3, turnedInAt: "2026-12-05T08:00:00.000Z" }]);
    expect(state.items.find((i) => i.id === w3)?.turnedInAt).toBeNull();
    await repo.upsertClassroomAssignments(U, [{ ...row, sourceItemId: w3 }]);
    await repo.markTurnedIn(U, [{ sourceItemId: w3, turnedInAt: "2026-12-05T08:00:00.000Z" }]);
    expect(state.assignments.find((a) => a.sourceItemId === w3)?.completedAt).toBe("2026-12-05T08:00:00.000Z");

    const t = { sourceItemId: itemId, courseId: c, courseLabel: "Bio", title: "Test", testDate: "2026-12-11", confidence: 0.8 };
    await repo.upsertDetectedTest(U, t, "stale");
    expect(state.tests).toEqual([]); // only for the content that was parsed
    await repo.upsertDetectedTest(U, t, "h1");
    await repo.upsertDetectedTest(U, { ...t, title: "Exam" }, "h1");
    await repo.upsertDetectedTest(U, { ...t, title: "Stale" }, "stale");
    expect(state.tests[0]).toMatchObject({ title: "Exam", status: "candidate", source: "detected" });
    await repo.clearDetectedCandidate(U, itemId, "stale");
    await repo.clearDetectedCandidate(V, itemId, "h1");
    expect(state.tests).toHaveLength(1);
    await repo.clearDetectedCandidate(U, itemId, "h1");
    expect(state.tests).toEqual([]);
    await repo.upsertDetectedTest(U, t, "h1");
    for (const status of ["confirmed", "dismissed"] as const) {
      state.tests[0].status = status;
      await repo.upsertDetectedTest(U, { ...t, title: "Changed" }, "h1");
      await repo.clearDetectedCandidate(U, itemId, "h1");
      expect(state.tests).toMatchObject([{ title: "Test", status }]);
    }
    await repo.upsertDetectedTest(V, t, "h1");
    expect(state.tests).toHaveLength(1);
  });

  it("claims pending items with a lease, newest first, and keeps the parse budget", async () => {
    const { repo, state } = fakeClassroomRepo();
    await repo.saveConnection(U, "sealed", []);
    const c = (await repo.upsertCourses(U, [{ id: "g1", name: "Bio" }])).get("g1")!.id;
    const items = await repo.upsertItems(U, [
      item(c, { classroomId: "old" }),
      item(c, { classroomId: "new", postedAt: "2026-12-03T09:00:00.000Z" }),
    ]);
    const claimed = await repo.claimPendingItems(10, { userId: U, dailyCap: 40 }, NOW);
    expect(claimed.map((i) => [i.id, i.courseName])).toEqual([
      [items.get("coursework:new")!.id, "Bio"],
      [items.get("coursework:old")!.id, "Bio"],
    ]);
    expect(await repo.claimPendingItems(10, { dailyCap: 40 }, later(1))).toEqual([]);
    const oldId = items.get("coursework:old")!.id;
    expect(await repo.bumpParseAttempt(oldId, "h1")).toBe(1);
    expect((await repo.claimPendingItems(10, { dailyCap: 40 }, later(2))).map((i) => i.parseAttempts)).toEqual([1]);
    // A stale parse (content rehashed mid-parse, a newer worker re-claimed it) changes nothing.
    const newId = items.get("coursework:new")!.id;
    await repo.upsertItems(U, [item(c, { classroomId: "new", postedAt: "2026-12-03T09:00:00.000Z", contentHash: "h2" })]);
    expect((await repo.claimPendingItems(10, { dailyCap: 40 }, later(3))).map((i) => i.id)).toEqual([newId]);
    const untouched = { parseStatus: "pending", parsedHash: null, parseAttempts: 0, parseStartedAt: later(3).toISOString() };
    expect(await repo.bumpParseAttempt(newId, "h1")).toBe(0);
    await repo.finishParse(newId, "done", "h1");
    expect(state.items.find((i) => i.id === newId)).toMatchObject(untouched);
    await repo.finishParse(oldId, "done", "h1");
    expect(state.items.find((i) => i.id === oldId)).toMatchObject({ parseStatus: "done", parsedHash: "h1", parseStartedAt: null });
    expect(await repo.claimPendingItems(10, { dailyCap: 40 }, later(30))).toHaveLength(1); // the newer lease expired
    expect(await repo.bumpParseAttempt("00000000-0000-4000-8000-00000000ffff", "h1")).toBe(0);

    expect(await repo.reserveParse(U, 1, 10_000, 3_000, NOW)).toBe("ok");
    expect(await repo.reserveParse(U, 1, 10_000, 3_000, NOW)).toBe("user_cap");
    expect(await repo.reserveParse(V, 5, 5_500, 3_000, NOW)).toBe("global_cap"); // 3_000 reserved + 3_000
    await repo.recordParseUsage(U, 100, 20, 2_500, 3_000, NOW);
    expect(await repo.reserveParse(V, 5, 5_500, 3_000, NOW)).toBe("ok"); // reconciled to 2_500 actual + 3_000
  });

  it("claims only items of users with an active connection who are below today's (UTC) parse cap", async () => {
    const { repo, state } = fakeClassroomRepo();
    const W = "00000000-0000-4000-8000-000000000003";
    const ids = new Map<string, string>();
    for (const user of [U, V, W]) {
      const c = (await repo.upsertCourses(user, [{ id: `g-${user}`, name: "Bio" }])).get(`g-${user}`)!.id;
      ids.set(user, (await repo.upsertItems(user, [item(c)])).get("coursework:w1")!.id);
    }
    await repo.saveConnection(U, "sealed", []);
    await repo.saveConnection(V, "sealed", []);
    await repo.failSync(V, "INVALID_GRANT", true); // needs_reconnect; W has no connection at all
    expect((await repo.claimPendingItems(10, { dailyCap: 2 }, NOW)).map((i) => i.id)).toEqual([ids.get(U)]);

    state.usage.push({ userId: U, date: "2026-12-05", parses: 2, inputTokens: 0, outputTokens: 0, costMicroUsd: 0 });
    expect(await repo.claimPendingItems(10, { dailyCap: 2 }, later(30))).toEqual([]);
    expect((await repo.claimPendingItems(10, { dailyCap: 3 }, later(30))).map((i) => i.id)).toEqual([ids.get(U)]);
    // The next UTC day starts fresh.
    expect((await repo.claimPendingItems(10, { dailyCap: 2 }, new Date("2026-12-06T00:30:00.000Z"))).map((i) => i.id)).toEqual([
      ids.get(U),
    ]);
  });
});

describe("fakeTestDetector", () => {
  const input = { courseName: "Bio", kind: "announcement" as const, title: "t", body: "b", postedOn: "2026-12-01", weekday: "Tuesday" };
  it("plays the script in order, recording inputs and throwing Errors", async () => {
    const ok = { kind: "refused" as const, inputTokens: 1, outputTokens: 2 };
    const d = fakeTestDetector([ok, new DetectorError("BAD_OUTPUT")]);
    expect(await d.detect(input)).toBe(ok);
    await expect(d.detect(input)).rejects.toMatchObject({ code: "BAD_OUTPUT" });
    await expect(d.detect(input)).rejects.toThrow("script exhausted");
    expect(d.calls).toHaveLength(3);
  });

});
