import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type pg from "pg";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { asService, asUser, freshDb, insertUser, resetRole } from "../../../test/db/helpers";
import { supabaseClassroomRepo } from "./supabase-repo";
import type { ClassroomRepo, ItemUpsert } from "./types";

// There is no PostgREST here, so the client is a replaying stub. It captures every builder call exactly as the repo
// made it (table, payload, onConflict, filters, select list, order; RPC name and args), then translates that capture
// mechanically into one SQL statement and runs it as service_role against the real migrations. Upserts replay
// PostgREST's merge-duplicates semantics (every payload column = excluded); RPCs are called by name with named args.

let db: pg.Client;
let a: string;
let b: string;
let calls: unknown[][];
let repo: ClassroomRepo;

beforeEach(async () => {
  db = await freshDb();
  a = await insertUser(db);
  b = await insertUser(db);
  calls = [];
  repo = supabaseClassroomRepo(replayingClient());
});
afterEach(async () => {
  await db.end();
});

const NOW = new Date("2026-12-05T12:00:00.000Z");
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const ident = (n: string) => {
  if (!/^[a-z_]+$/.test(n)) throw new Error(`bad identifier ${n}`);
  return n;
};
// Embedded resources the repo selects, and the foreign key PostgREST would follow.
const EMBEDS: Record<string, string> = { courses: "course_id" };

const toApi = (v: unknown): unknown =>
  v instanceof Date
    ? v.toISOString()
    : Array.isArray(v)
      ? v.map(toApi)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toApi(x)]))
        : v;
const toParam = (v: unknown) =>
  v !== null && typeof v === "object" && !(Array.isArray(v) && v.every((x) => typeof x !== "object")) ? JSON.stringify(v) : v;

async function asServiceRun(sql: string, values: unknown[]) {
  await asService(db);
  try {
    return (await db.query(sql, values)).rows.map(toApi) as Record<string, unknown>[];
  } finally {
    await resetRole(db);
  }
}

function replayingClient(): SupabaseClient {
  const builder = (start: unknown[]) => {
    const log: unknown[][] = [start];
    calls.push(log);
    const q: Record<string, unknown> = {};
    for (const m of ["select", "upsert", "update", "delete", "eq", "in", "not", "is", "order"]) {
      q[m] = (...args: unknown[]) => (log.push([m, ...args]), q);
    }
    const exec = async () => {
      try {
        return { data: await run(log), error: null };
      } catch (e) {
        const err = e as { message: string; code?: string };
        return { data: null, error: { message: err.message, code: err.code } };
      }
    };
    q.maybeSingle = async () => {
      const r = await exec();
      return r.error ? r : { data: (r.data as unknown[])[0] ?? null, error: null };
    };
    q.then = (resolve: (v: unknown) => void, reject: (e: unknown) => void) => exec().then(resolve, reject);
    return q;
  };
  return {
    from: (table: string) => builder(["from", table]),
    rpc: (name: string, args: Record<string, unknown>) => builder(["rpc", name, args]),
  } as unknown as SupabaseClient;
}

async function run(log: unknown[][]): Promise<unknown> {
  const [[kind, target, rpcArgs], ...rest] = log as [string, string, Record<string, unknown>][];
  if (kind === "rpc") {
    const { rows: meta } = await db.query<{ proretset: boolean; typtype: string }>(
      "select p.proretset, t.typtype from pg_proc p join pg_type t on t.oid = p.prorettype where p.proname = $1",
      [target],
    );
    if (meta.length !== 1) throw Object.assign(new Error(`no function ${target}`), { code: "PGRST202" });
    const keys = Object.keys(rpcArgs);
    const named = keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(", ");
    const values = keys.map((k) => toParam(rpcArgs[k]));
    const fn = `public.${ident(target)}(${named})`;
    const { proretset, typtype } = meta[0];
    if (proretset && (typtype === "c" || typtype === "p")) return asServiceRun(`select * from ${fn}`, values);
    const rows = await asServiceRun(`select ${fn} as r`, values);
    return proretset ? rows.map((r) => r.r) : (rows[0]?.r ?? null);
  }

  const table = ident(target);
  const values: unknown[] = [];
  const bind = (v: unknown) => (values.push(v), `$${values.length}`);
  const where: string[] = [];
  const order: string[] = [];
  let op = "select";
  let payload: Record<string, unknown> | Record<string, unknown>[] = {};
  let onConflict = "";
  let returning = "*";
  for (const [m, ...args] of rest as unknown[][]) {
    if (m === "upsert") {
      op = "upsert";
      payload = args[0] as typeof payload;
      onConflict = (args[1] as { onConflict: string }).onConflict;
    } else if (m === "update") {
      op = "update";
      payload = args[0] as Record<string, unknown>;
    } else if (m === "delete") op = "delete";
    else if (m === "select") {
      returning = (args[0] as string)
        .split(/,\s*/)
        .map((c) => {
          const embed = /^([a-z_]+)\(([a-z_]+)\)$/.exec(c);
          if (!embed) return `t.${ident(c)}`;
          const [, rel, col] = embed;
          return `(select json_build_object('${ident(col)}', r.${col}) from public.${ident(rel)} r where r.id = t.${EMBEDS[rel]}) as ${rel}`;
        })
        .join(", ");
    } else if (m === "eq") where.push(`t.${ident(args[0] as string)} = ${bind(args[1])}`);
    else if (m === "in") where.push(`t.${ident(args[0] as string)} = any(${bind(args[1])})`);
    else if (m === "is" && args[1] === null) where.push(`t.${ident(args[0] as string)} is null`);
    else if (m === "not" && args[1] === "in") {
      const list = (args[2] as string).replace(/^\(|\)$/g, "").split(",");
      where.push(`not (t.${ident(args[0] as string)} = any(${bind(list)}))`);
    } else if (m === "order") {
      order.push(`t.${ident(args[0] as string)} ${(args[1] as { ascending: boolean }).ascending ? "asc" : "desc"}`);
    } else throw new Error(`unsupported call ${String(m)}`);
  }
  const cond = where.length ? ` where ${where.join(" and ")}` : "";
  if (op === "select") {
    return asServiceRun(`select ${returning} from public.${table} t${cond}${order.length ? ` order by ${order.join(", ")}` : ""}`, values);
  }
  if (op === "delete") return asServiceRun(`delete from public.${table} t${cond}`, values);
  if (op === "update") {
    const p = payload as Record<string, unknown>;
    const set = Object.keys(p).map((c) => `${ident(c)} = ${bind(p[c])}`);
    return asServiceRun(`update public.${table} t set ${set.join(", ")}${cond} returning ${returning}`, values);
  }
  const rows = Array.isArray(payload) ? payload : [payload];
  const cols = Object.keys(rows[0]).map(ident);
  const tuples = rows.map((r) => `(${cols.map((c) => bind(r[c])).join(", ")})`);
  const conflictCols = onConflict.split(",").map(ident).join(", ");
  return asServiceRun(
    `insert into public.${table} as t (${cols.join(", ")}) values ${tuples.join(", ")}
     on conflict (${conflictCols}) do update set ${cols.map((c) => `${c} = excluded.${c}`).join(", ")} returning ${returning}`,
    values,
  );
}

async function q<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  await resetRole(db);
  return (await db.query(sql, values)).rows as T[];
}

async function connection(user: string) {
  return (
    await q<{ status: string; last_error: string | null; sync_started_at: Date | null; last_synced_at: Date | null }>(
      "select status, last_error, sync_started_at, last_synced_at from google_connections where user_id = $1",
      [user],
    )
  )[0];
}

describe("connections and the sync lease", () => {
  test("save, read, fail, reconnect and delete round-trip through the real table", async () => {
    await repo.saveConnection(a, "v1.iv.tag.ct", ["classroom.courses.readonly"]);
    expect(await repo.getConnection(a)).toEqual({
      userId: a,
      sealedToken: "v1.iv.tag.ct",
      scopes: ["classroom.courses.readonly"],
      status: "active",
      lastSyncedAt: null,
    });
    expect(await repo.getConnection(b)).toBeNull();

    expect(await repo.claimUserSync(a, 0, NOW)).toBe(true);
    await repo.failSync(a, "INVALID_GRANT", true);
    expect(await connection(a)).toMatchObject({ status: "needs_reconnect", last_error: "INVALID_GRANT" });
    expect(await repo.getConnectionStatus(a)).toEqual({ status: "needs_reconnect", lastSyncedAt: null, lastError: "INVALID_GRANT" });
    expect(await repo.getConnectionStatus(b)).toBeNull();
    expect((await connection(a)).sync_started_at?.toISOString()).toBe(NOW.toISOString()); // kept as back-off

    // Reconnecting clears the error and the back-off lease, so the new connection can sync immediately.
    await repo.saveConnection(a, "v1.new", ["s"]);
    expect(await connection(a)).toMatchObject({ status: "active", last_error: null, sync_started_at: null });
    expect((await repo.getConnection(a))?.sealedToken).toBe("v1.new");
    expect(await repo.claimUserSync(a, 0, later(1))).toBe(true);

    await repo.deleteConnection(a);
    expect(await repo.getConnection(a)).toBeNull();
    expect(await repo.getConnectionStatus(a)).toBeNull();
  });

  test("failSync keeps the lease, releaseSync frees it, finishSync records the sync and clears lease and error", async () => {
    await repo.saveConnection(a, "v1.t", []);
    expect(await repo.claimSyncBatch(5, NOW)).toEqual([a]);
    expect(await repo.claimUserSync(a, 0, NOW)).toBe(false);

    await repo.failSync(a, "RATE_LIMITED", false);
    expect(await connection(a)).toMatchObject({ status: "active", last_error: "RATE_LIMITED" });
    expect(await repo.claimUserSync(a, 0, later(1))).toBe(false); // lease doubles as back-off
    expect(await repo.claimSyncBatch(5, later(11))).toEqual([a]);

    await repo.releaseSync(a);
    expect((await connection(a)).sync_started_at).toBeNull();
    expect(await repo.claimUserSync(a, 0, later(12))).toBe(true);

    await repo.finishSync(a, later(13));
    const c = await connection(a);
    expect(c).toMatchObject({ last_error: null, sync_started_at: null });
    expect(c.last_synced_at?.toISOString()).toBe(later(13).toISOString());
    expect(await repo.claimUserSync(a, 60 * 60_000, later(14))).toBe(false); // synced a minute ago
    expect(await repo.claimUserSync(a, 60_000, later(15))).toBe(true);
  });
});

describe("upsertCourses", () => {
  const courses = async (user: string) =>
    q<{ classroom_id: string; name: string; active: boolean }>(
      "select classroom_id, name, active from courses where user_id = $1 order by classroom_id",
      [user],
    );

  test("keeps ids stable, renames, and deactivates the courses missing from a later list", async () => {
    await q("insert into courses(user_id, classroom_id, name) values ($1, 'g1', 'Other user')", [b]);
    const first = await repo.upsertCourses(a, [
      { id: "g1", name: "Bio" },
      { id: "g2", name: "Chem" },
    ]);
    expect([...first.keys()].sort()).toEqual(["g1", "g2"]);

    const second = await repo.upsertCourses(a, [{ id: "g2", name: "Chemistry" }]);
    expect(second).toEqual(new Map([["g2", { id: first.get("g2")!.id, name: "Chemistry" }]]));
    expect(await courses(a)).toEqual([
      { classroom_id: "g1", name: "Bio", active: false },
      { classroom_id: "g2", name: "Chemistry", active: true },
    ]);

    await repo.upsertCourses(a, []);
    expect((await courses(a)).map((c) => c.active)).toEqual([false, false]);

    const back = await repo.upsertCourses(a, [{ id: "g1", name: "Bio" }]);
    expect(back.get("g1")?.id).toBe(first.get("g1")!.id);
    expect((await courses(a)).map((c) => c.active)).toEqual([true, false]);
    expect(await courses(b)).toEqual([{ classroom_id: "g1", name: "Other user", active: true }]); // untouched
  });
});

async function course(user = a, classroomId = "g1", name = "Bio"): Promise<string> {
  return (await repo.upsertCourses(user, [{ id: classroomId, name }])).get(classroomId)!.id;
}
const itemOf = (courseId: string, over: Partial<ItemUpsert> = {}): ItemUpsert => ({
  kind: "coursework",
  classroomId: "w1",
  courseId,
  title: "Essay",
  body: "Write 500 words",
  dueAt: "2026-12-10T23:59:00.000Z",
  postedAt: "2026-12-01T09:00:00.000Z",
  link: "https://classroom.google.com/c/w1",
  contentHash: "h1",
  materials: [],
  ...over,
});
const parseState = async (id: string) =>
  (
    await q<{ parse_status: string; parse_attempts: number; parse_started_at: Date | null; title: string }>(
      "select parse_status, parse_attempts, parse_started_at, title from classroom_items where id = $1",
      [id],
    )
  )[0];

describe("upsertItems", () => {
  test("flags changed only on a new row or a new hash; an unchanged item keeps its parse state", async () => {
    const c = await course();
    const first = await repo.upsertItems(a, [itemOf(c), itemOf(c, { kind: "announcement", dueAt: null, link: null })]);
    const id = first.get("coursework:w1")!.id;
    expect(first.get("coursework:w1")?.changed).toBe(true);
    expect(first.get("announcement:w1")?.changed).toBe(true);
    expect(first.get("announcement:w1")?.id).not.toBe(id);

    await q(
      "update classroom_items set parse_status = 'done', parse_attempts = 2, parse_started_at = now(), parsed_hash = 'h1' where id = $1",
      [id],
    );
    const same = await repo.upsertItems(a, [itemOf(c, { title: "Essay (edited title, same hash)" })]);
    expect(same).toEqual(new Map([["coursework:w1", { id, changed: false }]]));
    expect(await parseState(id)).toMatchObject({ parse_status: "done", parse_attempts: 2, title: "Essay (edited title, same hash)" });
    expect((await parseState(id)).parse_started_at).not.toBeNull();

    const next = await repo.upsertItems(a, [itemOf(c, { contentHash: "h2" })]);
    expect(next).toEqual(new Map([["coursework:w1", { id, changed: true }]]));
    expect(await parseState(id)).toMatchObject({ parse_status: "pending", parse_attempts: 0, parse_started_at: null });
  });

  test("upsert writes materials on insert and on update; a missing key is an empty list", async () => {
    const c = await course();
    const mats = [{ title: "Lab sheet", link: "https://drive.google.com/x" }, { title: "Old", link: null }];
    const read = async () =>
      (await q<{ materials: unknown }>("select materials from classroom_items where user_id = $1 and classroom_id = 'w1'", [a]))[0].materials;
    await repo.upsertItems(a, [itemOf(c, { materials: mats })]);
    expect(await read()).toEqual(mats);
    await repo.upsertItems(a, [itemOf(c, { contentHash: "h2", materials: [{ title: "New", link: null }] })]);
    expect(await read()).toEqual([{ title: "New", link: null }]);
    await q("select public.upsert_classroom_items($1, $2::jsonb)", [
      a,
      JSON.stringify([
        { kind: "coursework", classroom_id: "w1", course_id: c, title: "Essay", body: "b", due_at: null, posted_at: "2026-12-01T09:00:00Z", link: null, content_hash: "h3" },
      ]),
    ]);
    expect(await read()).toEqual([]);
  });

  test("rejects an item whose course belongs to another user, and writes nothing", async () => {
    const theirs = await course(b);
    await expect(repo.upsertItems(a, [itemOf(theirs)])).rejects.toMatchObject({ code: "23503" });
    expect(await q("select id from classroom_items")).toEqual([]);
  });
});

async function seedItem(user = a): Promise<{ courseId: string; itemId: string }> {
  const courseId = await course(user);
  const itemId = (await repo.upsertItems(user, [itemOf(courseId)])).get("coursework:w1")!.id;
  return { courseId, itemId };
}
const assignment = async (itemId: string) =>
  (
    await q<{ title: string; due_at: Date; course_label: string; source: string; hidden_at: Date | null; completed_at: Date | null }>(
      "select title, due_at, course_label, source, hidden_at, completed_at from assignments where source_item_id = $1",
      [itemId],
    )
  )[0];

describe("upsertClassroomAssignments and markTurnedIn", () => {
  test("the assignment upsert inserts a classroom row and later updates the synced fields but leaves completed_at alone", async () => {
    const { courseId, itemId } = await seedItem();
    const row = { sourceItemId: itemId, courseId, courseLabel: "Bio", title: "Essay", dueAt: "2026-12-10T23:59:00.000Z" };
    await repo.upsertClassroomAssignments(a, [row]);
    expect(await assignment(itemId)).toMatchObject({ title: "Essay", source: "classroom", hidden_at: null, completed_at: null });

    await q("update assignments set completed_at = $2 where source_item_id = $1", [itemId, "2026-12-06T00:00:00Z"]);
    await repo.upsertClassroomAssignments(a, [{ ...row, title: "Essay v2", courseLabel: "Biology", dueAt: "2026-12-11T23:59:00.000Z" }]);
    const after = await assignment(itemId);
    expect(after).toMatchObject({ title: "Essay v2", course_label: "Biology", hidden_at: null });
    expect(after.due_at.toISOString()).toBe("2026-12-11T23:59:00.000Z");
    expect(after.completed_at?.toISOString()).toBe("2026-12-06T00:00:00.000Z");
    expect(await q("select id from assignments")).toHaveLength(1);
  });

  test("the assignment upsert never touches a hidden assignment", async () => {
    const { courseId, itemId } = await seedItem();
    const row = { sourceItemId: itemId, courseId, courseLabel: "Bio", title: "Essay", dueAt: "2026-12-10T23:59:00.000Z" };
    await repo.upsertClassroomAssignments(a, [row]);
    await q("update assignments set hidden_at = $2 where source_item_id = $1", [itemId, "2026-12-06T00:00:00Z"]);
    await repo.upsertClassroomAssignments(a, [{ ...row, title: "Essay v2", courseLabel: "Biology", dueAt: "2026-12-11T23:59:00.000Z" }]);
    const after = await assignment(itemId);
    expect(after).toMatchObject({ title: "Essay", course_label: "Bio", completed_at: null });
    expect(after.due_at.toISOString()).toBe("2026-12-10T23:59:00.000Z");
    expect(after.hidden_at?.toISOString()).toBe("2026-12-06T00:00:00.000Z");
  });

  test("the assignment upsert ignores a source item that belongs to another user", async () => {
    const { courseId, itemId } = await seedItem(b);
    await repo.upsertClassroomAssignments(a, [
      { sourceItemId: itemId, courseId, courseLabel: "Bio", title: "Stolen", dueAt: "2026-12-10T23:59:00.000Z" },
    ]);
    expect(await q("select id from assignments")).toEqual([]);
  });

  test("markTurnedIn completes once, never overwrites completed_at, and leaves already-marked items alone", async () => {
    const { courseId, itemId } = await seedItem();
    const row = { sourceItemId: itemId, courseId, courseLabel: "Bio", title: "Essay", dueAt: "2026-12-10T23:59:00.000Z" };
    await repo.upsertClassroomAssignments(a, [row]);

    await repo.markTurnedIn(a, [{ sourceItemId: itemId, turnedInAt: "2026-12-04T08:00:00.000Z" }]);
    expect((await assignment(itemId)).completed_at?.toISOString()).toBe("2026-12-04T08:00:00.000Z");

    // The student unchecks "done"; a later sync must not re-complete it.
    await q("update assignments set completed_at = null where source_item_id = $1", [itemId]);
    await repo.markTurnedIn(a, [{ sourceItemId: itemId, turnedInAt: "2026-12-05T08:00:00.000Z" }]);
    expect((await assignment(itemId)).completed_at).toBeNull();
    const [{ turned_in_at }] = await q<{ turned_in_at: Date }>("select turned_in_at from classroom_items where id = $1", [itemId]);
    expect(turned_in_at.toISOString()).toBe("2026-12-04T08:00:00.000Z");
  });

  test("markTurnedIn does not overwrite an existing completed_at, and ignores another user's item", async () => {
    const mine = await seedItem();
    const theirs = await seedItem(b);
    await repo.upsertClassroomAssignments(a, [
      { sourceItemId: mine.itemId, courseId: mine.courseId, courseLabel: "Bio", title: "Essay", dueAt: "2026-12-10T23:59:00.000Z" },
    ]);
    await q("update assignments set completed_at = '2026-12-01T00:00:00Z' where source_item_id = $1", [mine.itemId]);
    await repo.markTurnedIn(a, [
      { sourceItemId: mine.itemId, turnedInAt: "2026-12-04T08:00:00.000Z" },
      { sourceItemId: theirs.itemId, turnedInAt: "2026-12-04T08:00:00.000Z" },
    ]);
    expect((await assignment(mine.itemId)).completed_at?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    const rows = await q<{ id: string; turned_in_at: Date | null }>("select id, turned_in_at from classroom_items");
    expect(rows.find((r) => r.id === mine.itemId)?.turned_in_at).not.toBeNull();
    expect(rows.find((r) => r.id === theirs.itemId)?.turned_in_at).toBeNull();
  });

  const turnedIn = async (itemId: string) =>
    (await q<{ turned_in_at: Date | null }>("select turned_in_at from classroom_items where id = $1", [itemId]))[0].turned_in_at;

  test("markTurnedIn never completes a hidden assignment, and leaves its item unmarked", async () => {
    const { courseId, itemId } = await seedItem();
    await repo.upsertClassroomAssignments(a, [
      { sourceItemId: itemId, courseId, courseLabel: "Bio", title: "Essay", dueAt: "2026-12-10T23:59:00.000Z" },
    ]);
    await q("update assignments set hidden_at = '2026-12-03T00:00:00Z' where source_item_id = $1", [itemId]);
    await repo.markTurnedIn(a, [{ sourceItemId: itemId, turnedInAt: "2026-12-04T08:00:00.000Z" }]);
    expect((await assignment(itemId)).completed_at).toBeNull();
    expect(await turnedIn(itemId)).toBeNull();
  });

  test("markTurnedIn leaves an item with no assignment unmarked, so the assignment a later sync creates is completed", async () => {
    const { courseId, itemId } = await seedItem();
    await repo.markTurnedIn(a, [{ sourceItemId: itemId, turnedInAt: "2026-12-04T08:00:00.000Z" }]);
    expect(await turnedIn(itemId)).toBeNull();

    await repo.upsertClassroomAssignments(a, [
      { sourceItemId: itemId, courseId, courseLabel: "Bio", title: "Essay", dueAt: "2026-12-10T23:59:00.000Z" },
    ]);
    await repo.markTurnedIn(a, [{ sourceItemId: itemId, turnedInAt: "2026-12-04T08:00:00.000Z" }]);
    expect((await assignment(itemId)).completed_at?.toISOString()).toBe("2026-12-04T08:00:00.000Z");
    expect((await turnedIn(itemId))?.toISOString()).toBe("2026-12-04T08:00:00.000Z");
  });
});

describe("parsing", () => {
  const CAP = { dailyCap: 40 };
  beforeEach(async () => {
    await repo.saveConnection(a, "v1.iv.tag.ct", []);
    await repo.saveConnection(b, "v1.iv.tag.ct", []);
  });

  test("claimPendingItems leases pending items newest first with the course name; finishParse and bumpParseAttempt clear the lease", async () => {
    const c = await course(a, "g1", "Biology");
    const items = await repo.upsertItems(a, [
      itemOf(c, { classroomId: "old", postedAt: "2026-12-01T09:00:00.000Z" }),
      itemOf(c, { classroomId: "new", kind: "announcement", dueAt: null, link: null, postedAt: "2026-12-03T09:00:00.000Z" }),
    ]);
    const cb = await course(b);
    await repo.upsertItems(b, [itemOf(cb)]);

    const claimed = await repo.claimPendingItems(10, { userId: a, ...CAP }, NOW);
    expect(claimed).toEqual([
      {
        id: items.get("announcement:new")!.id,
        userId: a,
        kind: "announcement",
        title: "Essay",
        body: "Write 500 words",
        dueAt: null,
        postedAt: "2026-12-03T09:00:00.000Z",
        courseId: c,
        courseName: "Biology",
        contentHash: "h1",
        parseAttempts: 0,
      },
      expect.objectContaining({ id: items.get("coursework:old")!.id, dueAt: "2026-12-10T23:59:00.000Z" }),
    ]);
    expect(await repo.claimPendingItems(10, { userId: a, ...CAP }, later(1))).toEqual([]); // leased
    expect((await repo.claimPendingItems(10, CAP, later(1))).map((i) => i.userId)).toEqual([b]);

    const oldId = items.get("coursework:old")!.id;
    expect(await repo.bumpParseAttempt(oldId, "h1")).toBe(1);
    expect(await parseState(oldId)).toMatchObject({ parse_status: "pending", parse_attempts: 1, parse_started_at: null });
    expect((await repo.claimPendingItems(10, { userId: a, ...CAP }, later(2))).map((i) => i.parseAttempts)).toEqual([1]);

    await repo.finishParse(oldId, "done", "h1");
    expect(await parseState(oldId)).toMatchObject({ parse_status: "done", parse_started_at: null });
    expect(await repo.bumpParseAttempt(randomUUID(), "h1")).toBe(0);
  });

  test("a stale parse (content rehashed mid-parse) changes nothing: not the status, the attempts or the newer lease", async () => {
    const c = await course();
    const id = (await repo.upsertItems(a, [itemOf(c)])).get("coursework:w1")!.id;
    const [claimed] = await repo.claimPendingItems(10, { userId: a, ...CAP }, NOW);
    expect(claimed.contentHash).toBe("h1");

    // A sync lands mid-parse with new content (which also clears the lease), then the stale parse finishes.
    expect((await repo.upsertItems(a, [itemOf(c, { contentHash: "h2" })])).get("coursework:w1")?.changed).toBe(true);
    // A newer worker claims the new content.
    expect((await repo.claimPendingItems(10, { userId: a, ...CAP }, later(1))).map((i) => [i.id, i.contentHash])).toEqual([[id, "h2"]]);
    const untouched = { parse_status: "pending", parsed_hash: null, parse_attempts: 0, parse_started_at: later(1) };
    const row = async () =>
      (
        await q("select parse_status, parsed_hash, parse_attempts, parse_started_at from classroom_items where id = $1", [id])
      )[0];

    expect(await repo.bumpParseAttempt(id, claimed.contentHash)).toBe(0); // the current count; nothing bumped
    expect(await row()).toEqual(untouched);
    for (const status of ["done", "skipped", "failed"] as const) {
      await repo.finishParse(id, status, claimed.contentHash);
      expect(await row()).toEqual(untouched);
    }

    // The newer worker's own outcome lands.
    expect(await repo.bumpParseAttempt(id, "h2")).toBe(1);
    expect(await row()).toMatchObject({ parse_attempts: 1, parse_started_at: null });
    await repo.finishParse(id, "skipped", "h2");
    expect(await parseState(id)).toMatchObject({ parse_status: "skipped", parse_started_at: null });
  });

  test("upsertDetectedTest inserts a candidate, updates it while a candidate, and never changes a confirmed test", async () => {
    const { courseId, itemId } = await seedItem();
    const t = { sourceItemId: itemId, courseId, courseLabel: "Bio", title: "Unit 3 test", testDate: "2026-12-11", confidence: 0.8 };
    const stored = async () =>
      (
        await q(
          "select title, test_date::text as test_date, confidence, status, source, course_label, course_id from tests where source_item_id = $1",
          [itemId],
        )
      )[0];

    await repo.upsertDetectedTest(a, t, "h1");
    expect(await stored()).toMatchObject({ title: "Unit 3 test", test_date: "2026-12-11", status: "candidate", source: "detected", course_label: "Bio", course_id: courseId });
    expect((await stored()).confidence).toBeCloseTo(0.8);

    await repo.upsertDetectedTest(a, { ...t, title: "Stale", testDate: "2026-12-13", confidence: 0.9 }, "h0");
    expect(await stored()).toMatchObject({ title: "Unit 3 test", test_date: "2026-12-11" }); // stale hash: no-op
    await repo.upsertDetectedTest(a, { ...t, title: "Unit 3 exam", testDate: "2026-12-12", confidence: 0.9 }, "h1");
    expect(await stored()).toMatchObject({ title: "Unit 3 exam", test_date: "2026-12-12", status: "candidate" });

    await q("update tests set status = 'confirmed', test_date = '2026-12-15' where source_item_id = $1", [itemId]);
    await repo.upsertDetectedTest(a, { ...t, title: "Changed again", testDate: "2026-12-20", confidence: 0.5 }, "h1");
    expect(await stored()).toMatchObject({ title: "Unit 3 exam", test_date: "2026-12-15", status: "confirmed" });
    expect(await q("select id from tests")).toHaveLength(1);
  });

  test("upsertDetectedTest ignores another user's source item", async () => {
    const { courseId, itemId } = await seedItem(b);
    await repo.upsertDetectedTest(a, { sourceItemId: itemId, courseId, courseLabel: "Bio", title: "X", testDate: "2026-12-11", confidence: 0.8 }, "h1");
    expect(await q("select id from tests")).toEqual([]);
  });

  test("clearDetectedCandidate deletes the item's candidate for the current hash only, never a confirmed or dismissed test", async () => {
    const { courseId, itemId } = await seedItem();
    const t = { sourceItemId: itemId, courseId, courseLabel: "Bio", title: "Unit 3 test", testDate: "2026-12-11", confidence: 0.8 };
    await repo.upsertDetectedTest(a, t, "h1");
    await repo.clearDetectedCandidate(a, itemId, "h0");
    await repo.clearDetectedCandidate(b, itemId, "h1");
    expect(await q("select status from tests")).toEqual([{ status: "candidate" }]);
    await repo.clearDetectedCandidate(a, itemId, "h1");
    expect(await q("select id from tests")).toEqual([]);
    for (const status of ["confirmed", "dismissed"]) {
      await repo.upsertDetectedTest(a, t, "h1");
      await q("update tests set status = $2 where source_item_id = $1", [itemId, status]);
      await repo.clearDetectedCandidate(a, itemId, "h1");
      expect(await q("select status from tests")).toEqual([{ status }]);
      await q("delete from tests");
    }
  });

  test("claimPendingItems skips users without an active connection or at today's cap", async () => {
    await repo.failSync(b, "INVALID_GRANT", true);
    const ia = (await seedItem(a)).itemId;
    await seedItem(b);
    expect((await repo.claimPendingItems(10, CAP, NOW)).map((i) => i.id)).toEqual([ia]);
    await q("update classroom_items set parse_started_at = null");
    await q("insert into background_ai_usage(user_id, usage_date, parses) values ($1, '2026-12-05', 2)", [a]);
    expect(await repo.claimPendingItems(10, { dailyCap: 2 }, NOW)).toEqual([]);
    expect((await repo.claimPendingItems(10, { dailyCap: 3 }, NOW)).map((i) => i.id)).toEqual([ia]);
  });

  test("reserveParse and recordParseUsage reach the budget functions with their exact names and args", async () => {
    expect(await repo.reserveParse(a, 1, 10_000, 3_000, NOW)).toBe("ok");
    expect(await repo.reserveParse(a, 1, 10_000, 3_000, NOW)).toBe("user_cap");
    expect(await repo.reserveParse(b, 5, 5_000, 3_000, NOW)).toBe("global_cap");
    await repo.recordParseUsage(a, 100, 20, 2_500, 3_000, NOW);
    const [row] = await q<{ parses: number; input_tokens: string; cost_micro_usd: string }>(
      "select parses, input_tokens, cost_micro_usd from background_ai_usage where user_id = $1",
      [a],
    );
    expect(row).toEqual({ parses: 1, input_tokens: "100", cost_micro_usd: "2500" });
  });
});

test("the repo's new functions are service_role only", async () => {
  const { itemId } = await seedItem();
  for (const who of [a, null]) {
    await asUser(db, who);
    const attempts = [
      () => db.query("select * from upsert_classroom_items($1, '[]'::jsonb)", [a]),
      () => db.query("select upsert_classroom_assignments($1, '[]'::jsonb)", [a]),
      () => db.query("select mark_turned_in($1, '[]'::jsonb)", [a]),
      () => db.query("select bump_parse_attempt($1, 'h1')", [itemId]),
      () => db.query("select upsert_detected_test($1, $2, null, null, 'x', '2026-12-11', 0.5, 'h1')", [a, itemId]),
      () => db.query("select clear_detected_candidate($1, $2, 'h1')", [a, itemId]),
    ];
    for (const attempt of attempts) await expect(attempt()).rejects.toMatchObject({ code: "42501" });
  }
  await resetRole(db);
});
