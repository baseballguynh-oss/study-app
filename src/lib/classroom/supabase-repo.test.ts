import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, test } from "vitest";
import { supabaseClassroomRepo } from "./supabase-repo";

// A recording stub: each from()/rpc() opens a query whose builder calls are captured verbatim; the query resolves
// with the next canned response. The DB contract test (supabase-repo.db.test.ts) replays the same shapes as SQL.
type Call = [string, ...unknown[]];
type Response = { data: unknown; error: { message: string; code?: string } | null };

function recorder(responses: Response[] = []) {
  const queries: Call[][] = [];
  const next = (): Response => responses.shift() ?? { data: null, error: null };
  const builder = (calls: Call[]) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "upsert", "update", "delete", "insert", "eq", "in", "not", "is", "order"]) {
      q[m] = (...args: unknown[]) => (calls.push([m, ...args]), q);
    }
    q.maybeSingle = () => (calls.push(["maybeSingle"]), Promise.resolve(next()));
    q.then = (resolve: (v: unknown) => void, reject: (e: unknown) => void) => Promise.resolve(next()).then(resolve, reject);
    return q;
  };
  const client = {
    from(table: string) {
      const calls: Call[] = [["from", table]];
      queries.push(calls);
      return builder(calls);
    },
    rpc(name: string, args: unknown) {
      const calls: Call[] = [["rpc", name, args]];
      queries.push(calls);
      return builder(calls);
    },
  } as unknown as SupabaseClient;
  return { client, queries, repo: supabaseClassroomRepo(client) };
}

const U = "00000000-0000-4000-8000-000000000001";
const C1 = "00000000-0000-4000-8000-0000000000c1";
const I1 = "00000000-0000-4000-8000-0000000000a1";
const NOW = new Date("2026-12-05T12:00:00.000Z");
const ok = (data: unknown): Response => ({ data, error: null });

describe("connections", () => {
  test("saveConnection upserts the sealed token on user_id, active with last_error and the lease cleared", async () => {
    const { repo, queries } = recorder();
    await repo.saveConnection(U, "v1.sealed", ["s1", "s2"]);
    expect(queries).toEqual([
      [
        ["from", "google_connections"],
        [
          "upsert",
          {
            user_id: U,
            encrypted_refresh_token: "v1.sealed",
            scopes: ["s1", "s2"],
            status: "active",
            last_error: null,
            sync_started_at: null,
          },
          { onConflict: "user_id" },
        ],
      ],
    ]);
  });

  test("getConnection selects by user and maps the row; a missing row is null", async () => {
    const { repo, queries } = recorder([
      ok({
        user_id: U,
        encrypted_refresh_token: "v1.sealed",
        scopes: ["s1"],
        status: "needs_reconnect",
        last_synced_at: "2026-12-05T10:00:00+00:00",
      }),
      ok(null),
    ]);
    expect(await repo.getConnection(U)).toEqual({
      userId: U,
      sealedToken: "v1.sealed",
      scopes: ["s1"],
      status: "needs_reconnect",
      lastSyncedAt: "2026-12-05T10:00:00.000Z",
    });
    expect(queries[0]).toEqual([
      ["from", "google_connections"],
      ["select", "user_id, encrypted_refresh_token, scopes, status, last_synced_at"],
      ["eq", "user_id", U],
      ["maybeSingle"],
    ]);
    expect(await repo.getConnection(U)).toBeNull();
  });

  test("getConnectionStatus selects only status columns (never the token) and maps the row; a missing row is null", async () => {
    const { repo, queries } = recorder([
      ok({ status: "needs_reconnect", last_synced_at: "2026-12-05T10:00:00+00:00", last_error: "INVALID_GRANT" }),
      ok({ status: "active", last_synced_at: null, last_error: null }),
      ok(null),
    ]);
    expect(await repo.getConnectionStatus(U)).toEqual({
      status: "needs_reconnect",
      lastSyncedAt: "2026-12-05T10:00:00.000Z",
      lastError: "INVALID_GRANT",
    });
    expect(queries[0]).toEqual([
      ["from", "google_connections"],
      ["select", "status, last_synced_at, last_error"],
      ["eq", "user_id", U],
      ["maybeSingle"],
    ]);
    expect(await repo.getConnectionStatus(U)).toEqual({ status: "active", lastSyncedAt: null, lastError: null });
    expect(await repo.getConnectionStatus(U)).toBeNull();
  });

  test("deleteConnection deletes the user's row", async () => {
    const { repo, queries } = recorder();
    await repo.deleteConnection(U);
    expect(queries).toEqual([[["from", "google_connections"], ["delete"], ["eq", "user_id", U]]]);
  });
});

describe("sync lease", () => {
  test("claimSyncBatch calls claim_sync_batch and returns the claimed user ids", async () => {
    const { repo, queries } = recorder([ok([U])]);
    expect(await repo.claimSyncBatch(5, NOW)).toEqual([U]);
    expect(queries).toEqual([[["rpc", "claim_sync_batch", { p_limit: 5, p_now: NOW.toISOString() }]]]);
  });

  test("claimUserSync passes the minimum age as an interval in milliseconds", async () => {
    const { repo, queries } = recorder([ok(true), ok(false)]);
    expect(await repo.claimUserSync(U, 600_000, NOW)).toBe(true);
    expect(await repo.claimUserSync(U, 600_000, NOW)).toBe(false);
    expect(queries[0]).toEqual([
      ["rpc", "claim_user_sync", { p_user: U, p_min_age: "600000 milliseconds", p_now: NOW.toISOString() }],
    ]);
  });

  test("claimUserSync rejects a non-integer or negative age before any call", async () => {
    const { repo, queries } = recorder();
    await expect(repo.claimUserSync(U, -1, NOW)).rejects.toThrow(RangeError);
    await expect(repo.claimUserSync(U, 1.5, NOW)).rejects.toThrow(RangeError);
    expect(queries).toEqual([]);
  });

  test("finishSync, failSync and releaseSync patch only their columns", async () => {
    const { repo, queries } = recorder();
    await repo.finishSync(U, NOW);
    await repo.failSync(U, "RATE_LIMITED", false);
    await repo.failSync(U, "INVALID_GRANT", true);
    await repo.releaseSync(U);
    const where = ["eq", "user_id", U];
    expect(queries).toEqual([
      [["from", "google_connections"], ["update", { last_synced_at: NOW.toISOString(), sync_started_at: null, last_error: null }], where],
      [["from", "google_connections"], ["update", { last_error: "RATE_LIMITED" }], where],
      [["from", "google_connections"], ["update", { last_error: "INVALID_GRANT", status: "needs_reconnect" }], where],
      [["from", "google_connections"], ["update", { sync_started_at: null }], where],
    ]);
  });
});

describe("upsertCourses", () => {
  test("upserts on (user_id, classroom_id), reactivates, then deactivates the user's other courses", async () => {
    const { repo, queries } = recorder([
      ok([
        { id: C1, classroom_id: "g1", name: "Bio" },
        { id: I1, classroom_id: "g2", name: "Chem" },
      ]),
    ]);
    const map = await repo.upsertCourses(U, [
      { id: "g1", name: "Old" },
      { id: "g2", name: "Chem" },
      { id: "g1", name: "Bio" }, // duplicate: the last one wins (one upsert cannot touch a row twice)
    ]);
    expect(map).toEqual(
      new Map([
        ["g1", { id: C1, name: "Bio" }],
        ["g2", { id: I1, name: "Chem" }],
      ]),
    );
    expect(queries).toEqual([
      [
        ["from", "courses"],
        [
          "upsert",
          [
            { user_id: U, classroom_id: "g1", name: "Bio", active: true },
            { user_id: U, classroom_id: "g2", name: "Chem", active: true },
          ],
          { onConflict: "user_id,classroom_id" },
        ],
        ["select", "id, classroom_id, name"],
      ],
      [
        ["from", "courses"],
        ["update", { active: false }],
        ["eq", "user_id", U],
        ["eq", "active", true],
        ["not", "id", "in", `(${C1},${I1})`],
      ],
    ]);
  });

  test("an empty list deactivates all of the user's courses", async () => {
    const { repo, queries } = recorder();
    expect(await repo.upsertCourses(U, [])).toEqual(new Map());
    expect(queries).toEqual([
      [
        ["from", "courses"],
        ["update", { active: false }],
        ["eq", "user_id", U],
        ["eq", "active", true],
      ],
    ]);
  });
});

describe("items", () => {
  const item = {
    kind: "coursework" as const,
    classroomId: "w1",
    courseId: C1,
    title: "Essay",
    body: "Write it",
    dueAt: "2026-12-10T23:59:00.000Z",
    postedAt: "2026-12-01T09:00:00.000Z",
    link: "https://classroom.google.com/w1",
    contentHash: "h1",
    materials: [{ title: "Lab sheet", link: "https://drive.google.com/x" }],
  };

  test("upsertItems sends snake_case rows to upsert_classroom_items and keys the result kind:classroomId", async () => {
    const { repo, queries } = recorder([
      ok([
        { id: I1, kind: "coursework", classroom_id: "w1", changed: true },
        { id: C1, kind: "announcement", classroom_id: "w1", changed: false },
      ]),
    ]);
    const map = await repo.upsertItems(U, [
      { ...item, contentHash: "old" },
      item,
      { ...item, kind: "announcement", dueAt: null, link: null },
    ]);
    expect(map).toEqual(
      new Map([
        ["coursework:w1", { id: I1, changed: true }],
        ["announcement:w1", { id: C1, changed: false }],
      ]),
    );
    const row = {
      kind: "coursework",
      classroom_id: "w1",
      course_id: C1,
      title: "Essay",
      body: "Write it",
      due_at: "2026-12-10T23:59:00.000Z",
      posted_at: "2026-12-01T09:00:00.000Z",
      link: "https://classroom.google.com/w1",
      content_hash: "h1",
      materials: [{ title: "Lab sheet", link: "https://drive.google.com/x" }],
    };
    expect(queries).toEqual([
      [
        [
          "rpc",
          "upsert_classroom_items",
          { p_user: U, p_items: [row, { ...row, kind: "announcement", due_at: null, link: null }] },
        ],
      ],
    ]);
  });

  test("an empty upsertItems makes no call", async () => {
    const { repo, queries } = recorder();
    expect(await repo.upsertItems(U, [])).toEqual(new Map());
    expect(queries).toEqual([]);
  });

  test("upsertClassroomAssignments and markTurnedIn call their RPCs; empty lists make no call", async () => {
    const { repo, queries } = recorder();
    await repo.upsertClassroomAssignments(U, [
      { sourceItemId: I1, courseId: C1, courseLabel: "Bio", title: "Essay", dueAt: "2026-12-10T23:59:00.000Z" },
    ]);
    await repo.markTurnedIn(U, [{ sourceItemId: I1, turnedInAt: "2026-12-04T08:00:00.000Z" }]);
    await repo.upsertClassroomAssignments(U, []);
    await repo.markTurnedIn(U, []);
    expect(queries).toEqual([
      [
        [
          "rpc",
          "upsert_classroom_assignments",
          {
            p_user: U,
            p_rows: [{ source_item_id: I1, course_id: C1, course_label: "Bio", title: "Essay", due_at: "2026-12-10T23:59:00.000Z" }],
          },
        ],
      ],
      [["rpc", "mark_turned_in", { p_user: U, p_items: [{ source_item_id: I1, turned_in_at: "2026-12-04T08:00:00.000Z" }] }]],
    ]);
  });
});

describe("parsing", () => {
  test("claimPendingItems claims, then loads the claimed rows with the course name, newest posted first", async () => {
    const { repo, queries } = recorder([
      ok([I1]),
      ok([
        {
          id: I1,
          user_id: U,
          kind: "announcement",
          title: "Unit test Friday",
          body: "",
          due_at: null,
          posted_at: "2026-12-04T09:00:00+00:00",
          course_id: C1,
          content_hash: "h",
          parse_attempts: 1,
          courses: { name: "Bio" },
        },
      ]),
    ]);
    expect(await repo.claimPendingItems(10, { userId: U, dailyCap: 40 }, NOW)).toEqual([
      {
        id: I1,
        userId: U,
        kind: "announcement",
        title: "Unit test Friday",
        body: "",
        dueAt: null,
        postedAt: "2026-12-04T09:00:00.000Z",
        courseId: C1,
        courseName: "Bio",
        contentHash: "h",
        parseAttempts: 1,
      },
    ]);
    expect(queries).toEqual([
      [["rpc", "claim_pending_items", { p_limit: 10, p_user: U, p_now: NOW.toISOString(), p_cap: 40 }]],
      [
        ["from", "classroom_items"],
        ["select", "id, user_id, kind, title, body, due_at, posted_at, course_id, content_hash, parse_attempts, courses(name)"],
        ["in", "id", [I1]],
        ["order", "posted_at", { ascending: false }],
        ["order", "id", { ascending: true }],
      ],
    ]);
  });

  test("claimPendingItems without a user passes p_user null; nothing claimed makes no second query", async () => {
    const { repo, queries } = recorder([ok([])]);
    expect(await repo.claimPendingItems(3, { dailyCap: 7 }, NOW)).toEqual([]);
    expect(queries).toEqual([[["rpc", "claim_pending_items", { p_limit: 3, p_user: null, p_now: NOW.toISOString(), p_cap: 7 }]]]);
  });

  test("finishParse is one update guarded by the claimed content hash (a stale parse matches nothing)", async () => {
    const { repo, queries } = recorder();
    await repo.finishParse(I1, "done", "h");
    await repo.finishParse(I1, "failed", "stale");
    const guarded = (status: string, hash: string) => [
      ["from", "classroom_items"],
      ["update", { parse_status: status, parsed_hash: hash, parse_started_at: null }],
      ["eq", "id", I1],
      ["eq", "content_hash", hash],
    ];
    expect(queries).toEqual([guarded("done", "h"), guarded("failed", "stale")]);
  });

  test("bumpParseAttempt passes the claimed hash and returns the count, or 0 when the item is gone", async () => {
    const { repo, queries } = recorder([ok(2), ok(null)]);
    expect(await repo.bumpParseAttempt(I1, "h")).toBe(2);
    expect(await repo.bumpParseAttempt(I1, "h")).toBe(0);
    expect(queries).toEqual([
      [["rpc", "bump_parse_attempt", { p_item: I1, p_hash: "h" }]],
      [["rpc", "bump_parse_attempt", { p_item: I1, p_hash: "h" }]],
    ]);
  });

  test("upsertDetectedTest calls upsert_detected_test with the claimed content hash", async () => {
    const { repo, queries } = recorder();
    await repo.upsertDetectedTest(
      U,
      {
        sourceItemId: I1,
        courseId: C1,
        courseLabel: "Bio",
        title: "Unit 3 test",
        testDate: "2026-12-11",
        confidence: 0.9,
      },
      "h",
    );
    expect(queries).toEqual([
      [
        [
          "rpc",
          "upsert_detected_test",
          {
            p_user: U,
            p_source_item_id: I1,
            p_course_id: C1,
            p_course_label: "Bio",
            p_title: "Unit 3 test",
            p_test_date: "2026-12-11",
            p_confidence: 0.9,
            p_hash: "h",
          },
        ],
      ],
    ]);
  });

  test("clearDetectedCandidate calls clear_detected_candidate with the claimed content hash", async () => {
    const { repo, queries } = recorder();
    await repo.clearDetectedCandidate(U, I1, "h");
    expect(queries).toEqual([[["rpc", "clear_detected_candidate", { p_user: U, p_source_item_id: I1, p_hash: "h" }]]]);
  });

  test("reserveParse and recordParseUsage call the budget functions", async () => {
    const { repo, queries } = recorder([ok("user_cap"), ok(null)]);
    expect(await repo.reserveParse(U, 20, 5_000_000, 3_000, NOW)).toBe("user_cap");
    await repo.recordParseUsage(U, 100, 20, 2_500, 3_000, NOW);
    expect(queries).toEqual([
      [
        [
          "rpc",
          "reserve_background_parse",
          { p_user: U, p_cap: 20, p_budget_micro_usd: 5_000_000, p_estimate_micro_usd: 3_000, p_now: NOW.toISOString() },
        ],
      ],
      [
        [
          "rpc",
          "record_background_ai",
          {
            p_user: U,
            p_input: 100,
            p_output: 20,
            p_cost_micro_usd: 2_500,
            p_reserved_micro_usd: 3_000,
            p_now: NOW.toISOString(),
          },
        ],
      ],
    ]);
  });
});

test("a database or RPC error throws with its Postgres code attached", async () => {
  const fail = { data: null, error: { message: "boom", code: "XX000" } };
  const { repo } = recorder([fail, fail]);
  await expect(repo.reserveParse(U, 1, 1, 1, NOW)).rejects.toMatchObject({ code: "XX000" });
  await expect(repo.getConnection(U)).rejects.toMatchObject({ code: "XX000" });
});
