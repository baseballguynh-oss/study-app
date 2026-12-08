import { APIConnectionError, APIError } from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { DETECTION_SYSTEM_PROMPT, detectionUserContent } from "./detector";
import { BACKGROUND_PARSE_DAILY_CAP, parsePendingItems } from "./parse";
import { costMicroUsd } from "./pricing";
import { fakeClassroomRepo, fakeTestDetector, type FakeConnection, type FakeDetectedTest, type FakeItem, type FakeUsage } from "./test-fakes";
import { DetectorError, type Detection, type DetectorResult } from "./types";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const COURSE_A = "00000000-0000-4000-8000-0000000000c1";
const COURSE_B = "00000000-0000-4000-8000-0000000000c2";
const MODEL = "claude-haiku-5-5";
const NOW = new Date("2026-12-06T12:00:00.000Z"); // a Sunday; today = 2026-12-06 in UTC
const CODE = /^[A-Za-z0-9_.-]{1,64}$/;

let itemSeq = 0;
function item(over: Partial<FakeItem> = {}): FakeItem {
  const n = ++itemSeq;
  return {
    id: `00000000-0000-4000-9100-${String(n).padStart(12, "0")}`,
    userId: A,
    courseId: COURSE_A,
    kind: "announcement",
    classroomId: `g${n}`,
    title: "Quiz next Friday",
    body: "We will have a quiz on cells next Friday.",
    dueAt: null,
    postedAt: "2026-12-04T15:00:00.000Z", // Friday
    link: null,
    materials: [],
    contentHash: `hash-${n}`,
    parsedHash: null,
    parseStatus: "pending",
    parseAttempts: 0,
    parseStartedAt: null,
    turnedInAt: null,
    ...over,
  };
}

const ok = (d: Partial<Detection> = {}, inputTokens = 500, outputTokens = 40): DetectorResult => ({
  kind: "ok",
  detection: { isTest: true, title: "Bio quiz", date: "2026-12-11", confidence: 0.9, ...d },
  inputTokens,
  outputTokens,
});

function setup(
  items: FakeItem[],
  script: (DetectorResult | Error)[],
  opts: {
    usage?: FakeUsage[];
    budgetMicroUsd?: number;
    zones?: Record<string, string>;
    now?: Date;
    clock?: () => Date;
    deadline?: number;
    courseNames?: { a?: string; b?: string };
    tests?: FakeDetectedTest[];
  } = {},
) {
  const connection = (userId: string): FakeConnection => ({
    userId,
    sealedToken: "sealed",
    scopes: [],
    status: "active",
    lastSyncedAt: null,
    syncStartedAt: null,
    lastError: null,
  });
  const { repo, state } = fakeClassroomRepo({
    connections: new Map([A, B].map((u) => [u, connection(u)])),
    tests: opts.tests,
    courses: [
      { id: COURSE_A, userId: A, classroomId: "ca", name: opts.courseNames?.a ?? "Biology", active: true },
      { id: COURSE_B, userId: B, classroomId: "cb", name: opts.courseNames?.b ?? "Chemistry", active: true },
    ],
    items,
    usage: opts.usage,
  });
  const detector = fakeTestDetector(script);
  const logs: string[] = [];
  const now = opts.now ?? NOW;
  const timeZoneOf = vi.fn(async (userId: string) => opts.zones?.[userId] ?? "UTC");
  const deps = {
    repo,
    detector,
    model: MODEL,
    budgetMicroUsd: opts.budgetMicroUsd ?? 1_000_000,
    timeZoneOf,
    log: (code: string) => logs.push(code),
    deadline: opts.deadline ?? now.getTime() + 25_000,
    clock: opts.clock ?? (() => now),
  };
  return { repo, state, detector, logs, deps, timeZoneOf };
}

describe("parsePendingItems", () => {
  it("turns a scripted test detection into one candidate and marks the item done", async () => {
    const i = item();
    const { state, detector, deps } = setup([i], [ok()]);

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result).toEqual({ parsed: 1, candidates: 1, stoppedBy: "done" });
    expect(state.tests).toHaveLength(1);
    expect(state.tests[0]).toMatchObject({
      userId: A,
      sourceItemId: i.id,
      courseId: COURSE_A,
      courseLabel: "Biology",
      title: "Bio quiz",
      testDate: "2026-12-11",
      confidence: 0.9,
      status: "candidate",
    });
    expect(state.items[0]).toMatchObject({ parseStatus: "done", parsedHash: i.contentHash, parseStartedAt: null });
    expect(detector.calls).toEqual([
      {
        courseName: "Biology",
        kind: "announcement",
        title: "Quiz next Friday",
        body: "We will have a quiz on cells next Friday.",
        postedOn: "2026-12-04",
        weekday: "Friday",
      },
    ]);
  });

  it("reserves with the per-user cap and a byte-length upper-bound estimate, then records the real cost", async () => {
    const i = item();
    const { repo, state, detector, deps } = setup([i], [ok({}, 700, 60)]);
    const reserve = vi.spyOn(repo, "reserveParse");
    const record = vi.spyOn(repo, "recordParseUsage");

    await parsePendingItems(deps, { limit: 20 });

    const input = detector.calls[0];
    const bytes = Buffer.byteLength(DETECTION_SYSTEM_PROMPT + detectionUserContent(input), "utf8");
    const estimate = costMicroUsd(MODEL, bytes, 1024);
    expect(reserve).toHaveBeenCalledWith(A, BACKGROUND_PARSE_DAILY_CAP, 1_000_000, estimate, NOW);
    expect(record).toHaveBeenCalledWith(A, 700, 60, costMicroUsd(MODEL, 700, 60), estimate, NOW);
    expect(state.usage).toEqual([
      { userId: A, date: "2026-12-06", parses: 1, inputTokens: 700, outputTokens: 60, costMicroUsd: costMicroUsd(MODEL, 700, 60) },
    ]);
    expect(BACKGROUND_PARSE_DAILY_CAP).toBe(40);
  });

  it("counts a multibyte item in bytes for the estimate", async () => {
    const i = item({ title: "é".repeat(50), body: "\u{1F600}".repeat(100) });
    const { repo, detector, deps } = setup([i], [ok()]);
    const reserve = vi.spyOn(repo, "reserveParse");

    await parsePendingItems(deps, { limit: 20 });

    const content = detectionUserContent(detector.calls[0]);
    const bytes = Buffer.byteLength(DETECTION_SYSTEM_PROMPT + content, "utf8");
    expect(bytes).toBeGreaterThan((DETECTION_SYSTEM_PROMPT + content).length);
    expect(reserve.mock.calls[0][3]).toBe(costMicroUsd(MODEL, bytes, 1024));
  });

  it("makes no candidate for confidence 0.4 but still marks the item done", async () => {
    const { state, deps } = setup([item()], [ok({ confidence: 0.4 })]);

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result).toEqual({ parsed: 1, candidates: 0, stoppedBy: "done" });
    expect(state.tests).toEqual([]);
    expect(state.items[0].parseStatus).toBe("done");
  });

  it("accepts confidence exactly 0.5", async () => {
    const { state, deps } = setup([item()], [ok({ confidence: 0.5 })]);
    await parsePendingItems(deps, { limit: 20 });
    expect(state.tests).toHaveLength(1);
  });

  it.each([
    ["a non-ISO date", { date: "12/11/2026" }],
    ["yesterday", { date: "2026-12-05" }],
    ["posted + 181 days", { date: "2027-06-03" }],
    ["a null date", { date: null }],
    ["an impossible date", { date: "2026-02-30" }],
    ["a date with trailing text", { date: "2026-12-11T00:00" }],
    ["isTest false", { isTest: false }],
    ["NaN confidence", { confidence: Number.NaN }],
    ["infinite confidence", { confidence: Number.POSITIVE_INFINITY }],
    ["confidence above 1", { confidence: 1.5 }],
  ])("makes no candidate for %s, and the item is done", async (_label, d) => {
    const { state, deps } = setup([item()], [ok(d as Partial<Detection>)]);

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result).toEqual({ parsed: 1, candidates: 0, stoppedBy: "done" });
    expect(state.tests).toEqual([]);
    expect(state.items[0].parseStatus).toBe("done");
  });

  it("writes the candidate only for the content that was claimed", async () => {
    const i = item();
    const { repo, deps } = setup([i], [ok()]);
    const upsert = vi.spyOn(repo, "upsertDetectedTest");
    await parsePendingItems(deps, { limit: 20 });
    expect(upsert).toHaveBeenCalledWith(A, expect.objectContaining({ sourceItemId: i.id }), i.contentHash);
  });

  it.each([
    ["isTest false", { isTest: false }],
    ["confidence 0.4", { confidence: 0.4 }],
    ["a bad date", { date: "2026-02-30" }],
    ["a date out of the window", { date: "2026-12-05" }],
  ])("a re-parse with %s removes the item's earlier candidate but never a confirmed or dismissed test", async (_label, d) => {
    const [i1, i2, i3] = [item(), item(), item()];
    const test = (sourceItemId: string, status: FakeDetectedTest["status"], id: string): FakeDetectedTest => ({
      id,
      userId: A,
      sourceItemId,
      courseId: COURSE_A,
      courseLabel: "Biology",
      title: "Old quiz",
      testDate: "2026-12-11",
      confidence: 0.8,
      source: "detected",
      status,
    });
    const tests = [test(i1.id, "candidate", "t1"), test(i2.id, "confirmed", "t2"), test(i3.id, "dismissed", "t3")];
    const { repo, state, deps } = setup([i1, i2, i3], [ok(d as Partial<Detection>), ok(d as Partial<Detection>), ok(d as Partial<Detection>)], {
      tests,
    });
    const clear = vi.spyOn(repo, "clearDetectedCandidate");

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result).toMatchObject({ parsed: 3, candidates: 0 });
    expect(clear.mock.calls.map((c) => c[1]).sort()).toEqual([i1.id, i2.id, i3.id].sort());
    expect(clear).toHaveBeenCalledWith(A, i1.id, i1.contentHash);
    expect(state.tests.map((t) => [t.id, t.status])).toEqual([
      ["t2", "confirmed"],
      ["t3", "dismissed"],
    ]);
    expect(state.items.map((x) => x.parseStatus)).toEqual(["done", "done", "done"]);
  });

  it("a refusal or a skipped item leaves an earlier candidate alone", async () => {
    const i1 = item();
    const i2 = item({ postedAt: "2026-10-01T09:00:00.000Z" }); // over 30 days old: skipped without AI
    const candidate = (sourceItemId: string, id: string): FakeDetectedTest => ({
      id,
      userId: A,
      sourceItemId,
      courseId: COURSE_A,
      courseLabel: "Biology",
      title: "Old quiz",
      testDate: "2026-12-11",
      confidence: 0.8,
      source: "detected",
      status: "candidate",
    });
    const { repo, state, deps } = setup([i1, i2], [{ kind: "refused", inputTokens: 10, outputTokens: 0 }], {
      tests: [candidate(i1.id, "t1"), candidate(i2.id, "t2")],
    });
    const clear = vi.spyOn(repo, "clearDetectedCandidate");
    await parsePendingItems(deps, { limit: 20 });
    expect(clear).not.toHaveBeenCalled();
    expect(state.tests).toHaveLength(2);
  });

  it("accepts posted + 180 days and today as the bounds", async () => {
    const { state, deps } = setup([item(), item()], [ok({ date: "2027-06-02" }), ok({ date: "2026-12-06" })]);
    const result = await parsePendingItems(deps, { limit: 20 });
    expect(result.candidates).toBe(2);
    expect(state.tests.map((t) => t.testDate).sort()).toEqual(["2026-12-06", "2027-06-02"]);
  });

  it("cleans a hostile 200-char title to one line of at most 120 chars", async () => {
    const hostile = "‮Evil\nquiz\t" + "x".repeat(200);
    const { state, deps } = setup([item()], [ok({ title: hostile })]);

    await parsePendingItems(deps, { limit: 20 });

    const title = state.tests[0].title;
    expect([...title].length).toBeLessThanOrEqual(120);
    expect(title).not.toMatch(/[‪-‮⁦-⁩\n\t]/);
    expect(title.startsWith("Evil quiz x")).toBe(true);
  });

  it("falls back to the item title, then to \"Test\", and to \"Untitled course\" for an empty course name", async () => {
    const i1 = item({ title: "Unit 3\nquiz", postedAt: "2026-12-04T15:00:00.000Z" });
    const i2 = item({ title: "‮  ", postedAt: "2026-12-04T14:00:00.000Z" });
    const { state, deps } = setup([i1, i2], [ok({ title: null }), ok({ title: " ⁦ " })], { courseNames: { a: " \n" } });

    await parsePendingItems(deps, { limit: 20 });

    expect(state.tests.find((t) => t.sourceItemId === i1.id)?.title).toBe("Unit 3 quiz");
    expect(state.tests.find((t) => t.sourceItemId === i2.id)?.title).toBe("Test");
    expect(state.tests.every((t) => t.courseLabel === "Untitled course")).toBe(true);
  });

  it("clamps the course label to 80 chars on one line", async () => {
    const { state, deps } = setup([item()], [ok()], { courseNames: { a: "AP\tBiology " + "y".repeat(200) } });
    await parsePendingItems(deps, { limit: 20 });
    expect(state.tests[0].courseLabel).toBe(("AP Biology " + "y".repeat(200)).slice(0, 80));
  });

  it("marks a refusal skipped and records its usage", async () => {
    const refused: DetectorResult = { kind: "refused", inputTokens: 300, outputTokens: 5 };
    const { state, deps } = setup([item()], [refused]);

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result).toEqual({ parsed: 1, candidates: 0, stoppedBy: "done" });
    expect(state.items[0].parseStatus).toBe("skipped");
    expect(state.tests).toEqual([]);
    expect(state.usage[0]).toMatchObject({ parses: 1, inputTokens: 300, outputTokens: 5, costMicroUsd: costMicroUsd(MODEL, 300, 5) });
  });

  it("leaves the item pending with one attempt on a detector throw, keeps the reservation and logs the code only", async () => {
    const i = item();
    const { repo, state, deps, logs } = setup([i], [new DetectorError("BAD_OUTPUT")]);
    const record = vi.spyOn(repo, "recordParseUsage");
    const reserve = vi.spyOn(repo, "reserveParse");

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result).toEqual({ parsed: 0, candidates: 0, stoppedBy: "done" });
    expect(state.items[0]).toMatchObject({ parseStatus: "pending", parseAttempts: 1, parseStartedAt: null });
    expect(record).not.toHaveBeenCalled();
    expect(state.usage[0].costMicroUsd).toBe(reserve.mock.calls[0][3]);
    expect(logs).toEqual(["BAD_OUTPUT"]);
  });

  it("logs only a safe code for an arbitrary error", async () => {
    const leaky = Object.assign(new Error("Quiz next Friday leaked"), { code: "contains spaces and text" });
    const { deps, logs } = setup([item()], [leaky]);
    const result = await parsePendingItems(deps, { limit: 20 });
    expect(result.stoppedBy).toBe("api_error");
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(CODE);
    expect(logs[0]).not.toContain("Quiz");
  });

  it("marks the item failed on the third DetectorError", async () => {
    const i = item();
    const { state, deps } = setup([i], [new DetectorError("BAD_OUTPUT"), new DetectorError("BAD_OUTPUT"), new DetectorError("BAD_OUTPUT")]);
    const later = (m: number) => new Date(NOW.getTime() + m * 60_000);

    for (const [n, m] of [[1, 0], [2, 1], [3, 2]] as const) {
      await parsePendingItems({ ...deps, clock: () => later(m), deadline: later(m).getTime() + 25_000 }, { limit: 20 });
      expect(state.items[0].parseAttempts).toBe(n);
    }
    expect(state.items[0].parseStatus).toBe("failed");
    expect(state.items[0].parsedHash).toBe(i.contentHash);
  });

  it.each([
    ["an API status error", () => new APIError(401, undefined, "invalid x-api-key", new Headers())],
    ["a connection error", () => new APIConnectionError({ message: "connection refused" })],
    ["an unknown error", () => new Error("boom")],
  ])("stops the run on %s without bumping or finishing the item", async (_label, makeError) => {
    const a1 = item({ postedAt: "2026-12-04T18:00:00.000Z" });
    const a2 = item({ postedAt: "2026-12-04T17:00:00.000Z" });
    const b1 = item({ userId: B, courseId: COURSE_B, postedAt: "2026-12-04T16:00:00.000Z" });
    const { repo, state, detector, deps, logs } = setup([a1, a2, b1], [makeError(), ok(), ok()]);
    const record = vi.spyOn(repo, "recordParseUsage");
    const bump = vi.spyOn(repo, "bumpParseAttempt");
    const finish = vi.spyOn(repo, "finishParse");
    const reserve = vi.spyOn(repo, "reserveParse");

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result).toEqual({ parsed: 0, candidates: 0, stoppedBy: "api_error" });
    expect(detector.calls).toHaveLength(1);
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(bump).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    expect(state.usage[0].costMicroUsd).toBe(reserve.mock.calls[0][3]);
    for (const x of state.items) expect(x).toMatchObject({ parseStatus: "pending", parseAttempts: 0 });
    expect(state.tests).toEqual([]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(CODE);
  });

  it("does not finish an item whose content was rehashed during detection", async () => {
    const i = item();
    const { state, detector, deps } = setup([i], [ok()]);
    const detect = detector.detect.bind(detector);
    detector.detect = async (input) => {
      const r = await detect(input);
      // A concurrent sync stores new content: new hash, back to pending with attempts reset.
      Object.assign(state.items[0], { contentHash: "hash-new", parseStatus: "pending", parseAttempts: 0, parseStartedAt: null });
      return r;
    };

    await parsePendingItems(deps, { limit: 20 });

    expect(state.items[0]).toMatchObject({ contentHash: "hash-new", parseStatus: "pending", parseAttempts: 0, parsedHash: null });
    expect(state.tests).toEqual([]); // the stale detection writes no candidate either
  });

  it("does not claim the items of a user already at today's cap, and parses another user's items", async () => {
    const a1 = item({ postedAt: "2026-12-04T18:00:00.000Z" });
    const a2 = item({ postedAt: "2026-12-04T17:00:00.000Z" });
    const b1 = item({ userId: B, courseId: COURSE_B, postedAt: "2026-12-04T16:00:00.000Z" });
    const usage: FakeUsage[] = [{ userId: A, date: "2026-12-06", parses: 40, inputTokens: 0, outputTokens: 0, costMicroUsd: 0 }];
    const { repo, state, detector, deps } = setup([a1, a2, b1], [ok()], { usage });
    const reserve = vi.spyOn(repo, "reserveParse");

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result).toEqual({ parsed: 1, candidates: 1, stoppedBy: "done" });
    expect(detector.calls).toHaveLength(1);
    expect(reserve.mock.calls.map((c) => c[0])).toEqual([B]);
    expect(state.items.find((x) => x.id === a1.id)?.parseStartedAt).toBeNull(); // not leased
    expect(state.items.find((x) => x.id === a1.id)?.parseStatus).toBe("pending");
    expect(state.items.find((x) => x.id === a2.id)?.parseStatus).toBe("pending");
    expect(state.items.find((x) => x.id === b1.id)?.parseStatus).toBe("done");
    expect(state.tests.map((t) => t.userId)).toEqual([B]);
  });

  it("on user_cap (reached after the claim) leaves that user's items pending and still parses another user's items", async () => {
    const a1 = item({ postedAt: "2026-12-04T18:00:00.000Z" });
    const a2 = item({ postedAt: "2026-12-04T17:00:00.000Z" });
    const b1 = item({ userId: B, courseId: COURSE_B, postedAt: "2026-12-04T16:00:00.000Z" });
    const { repo, state, detector, deps } = setup([a1, a2, b1], [ok()]);
    const realReserve = repo.reserveParse.bind(repo);
    const reserve = vi
      .spyOn(repo, "reserveParse")
      .mockImplementation(async (userId, ...rest) => (userId === A ? "user_cap" : realReserve(userId, ...rest)));

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result).toEqual({ parsed: 1, candidates: 1, stoppedBy: "done" });
    expect(detector.calls).toHaveLength(1);
    expect(reserve.mock.calls.map((c) => c[0])).toEqual([A, B]);
    expect(state.items.find((x) => x.id === a1.id)?.parseStatus).toBe("pending");
    expect(state.items.find((x) => x.id === a2.id)?.parseStatus).toBe("pending");
    expect(state.items.find((x) => x.id === b1.id)?.parseStatus).toBe("done");
    expect(state.tests.map((t) => t.userId)).toEqual([B]);
  });

  it("stops on global_cap without calling the detector again and leaves the rest pending", async () => {
    const i1 = item({ postedAt: "2026-12-04T18:00:00.000Z" });
    const i2 = item({ postedAt: "2026-12-04T17:00:00.000Z" });
    const i3 = item({ postedAt: "2026-12-04T16:00:00.000Z" });
    // The first reservation (~600) fits; its real cost (1000) then uses the whole budget.
    const { state, detector, deps } = setup([i1, i2, i3], [ok({}, 5000, 1000), ok(), ok()], { budgetMicroUsd: 1000 });

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result).toEqual({ parsed: 1, candidates: 1, stoppedBy: "global_cap" });
    expect(detector.calls).toHaveLength(1);
    expect(state.items.map((x) => x.parseStatus)).toEqual(["done", "pending", "pending"]);
  });

  it("returns deadline before any call when the deadline has passed", async () => {
    const { repo, state, detector, deps } = setup([item()], [ok()], { deadline: NOW.getTime() - 1 });
    const claim = vi.spyOn(repo, "claimPendingItems");

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result).toEqual({ parsed: 0, candidates: 0, stoppedBy: "deadline" });
    expect(claim).not.toHaveBeenCalled();
    expect(detector.calls).toEqual([]);
    expect(state.items[0]).toMatchObject({ parseStatus: "pending", parseStartedAt: null });
  });

  it("checks the deadline before each item", async () => {
    let t = NOW.getTime();
    const clock = () => new Date(t);
    const i1 = item({ postedAt: "2026-12-04T18:00:00.000Z" });
    const i2 = item({ postedAt: "2026-12-04T17:00:00.000Z" });
    const { state, detector, deps } = setup([i1, i2], [ok(), ok()], { clock, deadline: NOW.getTime() + 25_000 });
    const detect = detector.detect.bind(detector);
    detector.detect = async (input) => {
      t += 30_000;
      return detect(input);
    };

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result).toEqual({ parsed: 1, candidates: 1, stoppedBy: "deadline" });
    expect(state.items.map((x) => x.parseStatus)).toEqual(["done", "pending"]);
  });

  it("skips announcements older than 30 days and past-due coursework without a reservation", async () => {
    const old = item({ postedAt: "2026-11-05T12:00:00.000Z" }); // 31 days before today
    const pastDue = item({ kind: "coursework", dueAt: "2026-12-06T11:59:00.000Z", postedAt: "2026-12-01T12:00:00.000Z" });
    const { repo, state, detector, deps } = setup([old, pastDue], []);
    const reserve = vi.spyOn(repo, "reserveParse");

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result).toEqual({ parsed: 0, candidates: 0, stoppedBy: "done" });
    expect(reserve).not.toHaveBeenCalled();
    expect(detector.calls).toEqual([]);
    expect(state.usage).toEqual([]);
    expect(state.items.map((x) => [x.parseStatus, x.parsedHash])).toEqual([
      ["skipped", old.contentHash],
      ["skipped", pastDue.contentHash],
    ]);
  });

  it("parses a 30-day-old announcement, coursework due later and coursework without a due date", async () => {
    const edge = item({ postedAt: "2026-11-06T12:00:00.000Z" });
    const future = item({ kind: "coursework", dueAt: "2026-12-06T12:01:00.000Z", postedAt: "2026-11-06T11:00:00.000Z" });
    const undated = item({ kind: "coursework", dueAt: null, postedAt: "2026-11-06T10:00:00.000Z" });
    const { detector, deps } = setup([edge, future, undated], [ok({ isTest: false }), ok({ isTest: false }), ok({ isTest: false })]);

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result.parsed).toBe(3);
    expect(detector.calls).toHaveLength(3);
  });

  it("gives a late-night Los Angeles student a candidate for a test today", async () => {
    // 23:30 on Sunday Dec 6 in LA is 07:30 UTC on Dec 7.
    const now = new Date("2026-12-07T07:30:00.000Z");
    const i = item({ postedAt: "2026-12-07T06:00:00.000Z" }); // 22:00 Dec 6 in LA
    const { state, detector, deps, timeZoneOf } = setup([i], [ok({ date: "2026-12-06" })], {
      now,
      zones: { [A]: "America/Los_Angeles" },
    });

    const result = await parsePendingItems(deps, { limit: 20 });

    expect(result.candidates).toBe(1);
    expect(state.tests[0].testDate).toBe("2026-12-06");
    expect(detector.calls[0]).toMatchObject({ postedOn: "2026-12-06", weekday: "Sunday" });
    expect(timeZoneOf).toHaveBeenCalledWith(A);
  });

  it("falls back to UTC for an invalid zone and looks each user's zone up once", async () => {
    const { detector, deps, timeZoneOf } = setup(
      [item({ postedAt: "2026-12-04T23:30:00.000Z" }), item({ postedAt: "2026-12-04T23:00:00.000Z" })],
      [ok(), ok()],
      { zones: { [A]: "Not/AZone" } },
    );

    await parsePendingItems(deps, { limit: 20 });

    expect(detector.calls.map((c) => c.postedOn)).toEqual(["2026-12-04", "2026-12-04"]);
    expect(timeZoneOf).toHaveBeenCalledTimes(1);
  });

  it("claims only the given user's items, up to the limit", async () => {
    const a1 = item({ postedAt: "2026-12-04T18:00:00.000Z" });
    const a2 = item({ postedAt: "2026-12-04T17:00:00.000Z" });
    const b1 = item({ userId: B, courseId: COURSE_B, postedAt: "2026-12-04T19:00:00.000Z" });
    const { repo, state, deps } = setup([a1, a2, b1], [ok()]);
    const claim = vi.spyOn(repo, "claimPendingItems");

    await parsePendingItems(deps, { limit: 1, userId: A });

    expect(claim).toHaveBeenCalledWith(1, { userId: A, dailyCap: BACKGROUND_PARSE_DAILY_CAP }, NOW);
    expect(state.items.map((x) => x.parseStatus)).toEqual(["done", "pending", "pending"]);
  });

  it("never logs item text or the model's title", async () => {
    const { deps, logs } = setup(
      [item(), item(), item()],
      [ok({ title: "SECRET TITLE" }), new DetectorError("BAD_OUTPUT"), { kind: "refused", inputTokens: 1, outputTokens: 1 }],
    );
    await parsePendingItems(deps, { limit: 20 });
    for (const l of logs) {
      expect(l).toMatch(CODE);
      expect(l).not.toMatch(/SECRET|Quiz|quiz/);
    }
  });
});
