import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type pg from "pg";
import { afterEach, beforeEach, expect, test } from "vitest";
import { FREE_DAILY_HELP_USES } from "@/lib/paywall/features";
import { asUser, connectSameDb, freshDb, insertUser } from "../../test/db/helpers";

let db: pg.Client;
let u: string;
const extra: pg.Client[] = [];
const T1 = "2026-12-07T18:00:00Z";

beforeEach(async () => {
  db = await freshDb();
  u = await insertUser(db, { timezone: "America/Los_Angeles" });
});
afterEach(async () => {
  await Promise.all(extra.splice(0).map((c) => c.end()));
  await db.end();
});

async function thread(user = u, assignmentId: string | null = null): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "insert into chat_threads (user_id, assignment_id, mode, title) values ($1,$2,'guide','Help') returning id",
    [user, assignmentId],
  );
  return rows[0].id;
}
async function call(user: string, t: string, now = T1) {
  const { rows } = await db.query("select * from consume_help_use($1,$2,$3)", [user, t, now]);
  return rows[0] as { allowed: boolean; charged: boolean; remaining: number | null };
}
async function used(user = u): Promise<number[]> {
  const { rows } = await db.query("select uses_consumed from daily_usage where user_id=$1", [user]);
  return rows.map((r) => r.uses_consumed);
}
async function assignment(user = u): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    "insert into assignments (user_id, title, due_at) values ($1,'HW', now()) returning id",
    [user],
  );
  return rows[0].id;
}
async function message(t: string, role: string, at: string, user = u) {
  await db.query("insert into chat_messages (thread_id, user_id, role, content, created_at) values ($1,$2,$3,'x',$4)", [
    t,
    user,
    role,
    at,
  ]);
}

test("consume_help_use raises THREAD_NOT_FOUND for another user's thread", async () => {
  const other = await insertUser(db, { timezone: "UTC" });
  const t = await thread(other);
  const before = await used();
  await expect(db.query("select * from consume_help_use($1,$2,$3)", [u, t, T1])).rejects.toMatchObject({
    code: "P0002",
    message: expect.stringContaining("THREAD_NOT_FOUND"),
  });
  expect(await used()).toEqual(before);
  expect(await used(other)).toEqual([]);
});

test("two concurrent first messages on one new thread charge one use", async () => {
  const t = await thread();
  const c1 = await connectSameDb(db);
  const c2 = await connectSameDb(db);
  extra.push(c1, c2);
  await c1.query("begin");
  await c2.query("begin");
  const run = async (c: pg.Client) => {
    const r = await c.query("select * from consume_help_use($1,$2,$3)", [u, t, T1]);
    await c.query("commit");
    return r.rows[0].charged as boolean;
  };
  const res = await Promise.all([run(c1), run(c2)]);
  expect(res.sort()).toEqual([false, true]);
  expect(await used()).toEqual([1]);
});

test("0 uses left still continues today's thread", async () => {
  const ts = [await thread(), await thread(), await thread()];
  for (const t of ts) await call(u, t);
  expect(await call(u, ts[0])).toMatchObject({ allowed: true, charged: false, remaining: 0 });
  expect((await call(u, await thread())).allowed).toBe(false);
});

test("premium to free mid-day", async () => {
  await db.query("insert into subscriptions(user_id,status) values ($1,'active')", [u]);
  for (let i = 0; i < 4; i++) expect(await call(u, await thread())).toMatchObject({ allowed: true, charged: false });
  expect(await used()).toEqual([]);
  await db.query("update subscriptions set status='canceled' where user_id=$1", [u]);
  expect(await call(u, await thread())).toMatchObject({ allowed: true, charged: true, remaining: 2 });
});

test("null subscription status is free", async () => {
  await db.query("insert into subscriptions(user_id,status) values ($1,null)", [u]);
  expect(await call(u, await thread())).toMatchObject({ allowed: true, charged: true, remaining: 2 });
});

test("refund_help_use returns the use and drops the grant", async () => {
  const t = await thread();
  await call(u, t);
  expect(await used()).toEqual([1]);
  expect((await db.query("select refund_help_use($1,$2,$3) r", [u, t, T1])).rows[0].r).toBe(true);
  expect(await used()).toEqual([0]);
  expect(await call(u, t)).toMatchObject({ charged: true, remaining: 2 });
  expect((await db.query("select refund_help_use($1,$2,$3) r", [u, t, T1])).rows[0].r).toBe(true);
  expect((await db.query("select refund_help_use($1,$2,$3) r", [u, t, T1])).rows[0].r).toBe(false);
  expect(await used()).toEqual([0]);
});

const refund = async (t: string) =>
  (await db.query("select refund_help_use($1,$2) r", [u, t])).rows[0].r as boolean;
const saveExchange = (t: string) => db.query("select * from save_help_exchange($1,$2,'Q','A',false)", [u, t]);
const grants = async (t: string) =>
  (await db.query("select local_date from help_use_grants where user_id=$1 and thread_id=$2", [u, t])).rows.length;

test("a save after a concurrent request's refund restores the grant and the use", async () => {
  const t = await thread();
  expect(await call(u, t, new Date().toISOString())).toMatchObject({ charged: true }); // A
  expect(await call(u, t, new Date().toISOString())).toMatchObject({ charged: false }); // B relies on A's grant
  expect(await refund(t)).toBe(true); // A fails before any text
  expect(await used()).toEqual([0]);
  await saveExchange(t); // B finishes
  expect(await grants(t)).toBe(1);
  expect(await used()).toEqual([1]);
});

test("a refund after a concurrent request saved on the thread keeps the use", async () => {
  const t = await thread();
  await call(u, t, new Date().toISOString()); // A charged
  await call(u, t, new Date().toISOString()); // B re-uses
  await saveExchange(t); // B finishes first
  expect(await refund(t)).toBe(false); // A fails later
  expect(await grants(t)).toBe(1);
  expect(await used()).toEqual([1]);
});

test("saving an exchange on a granted thread does not charge again", async () => {
  const t = await thread();
  await call(u, t, new Date().toISOString());
  await saveExchange(t);
  await saveExchange(t);
  expect(await used()).toEqual([1]);
  expect(await grants(t)).toBe(1);
});

test("saving an exchange never charges a premium student", async () => {
  await db.query("insert into subscriptions(user_id,status) values ($1,'active')", [u]);
  const t = await thread();
  await saveExchange(t);
  expect(await used()).toEqual([]);
  expect(await grants(t)).toBe(0);
});

test("help_session_messages counts only today's user messages", async () => {
  const t = await thread();
  // 2026-12-07 23:59 PST = 12-08 07:59Z; 2026-12-08 00:01 PST = 08:01Z
  await message(t, "user", "2026-12-08T07:59:00Z");
  await message(t, "user", "2026-12-08T07:59:10Z");
  await message(t, "assistant", "2026-12-08T07:59:20Z");
  await message(t, "user", "2026-12-08T08:01:00Z");
  await message(t, "assistant", "2026-12-08T08:01:10Z");
  const count = async (now: string) =>
    (await db.query("select help_session_messages($1,$2,$3) n", [u, t, now])).rows[0].n;
  expect(await count("2026-12-08T08:05:00Z")).toBe(1);
  expect(await count("2026-12-08T07:59:30Z")).toBe(2);
  await call(u, t, "2026-12-08T07:59:30Z");
  expect(await call(u, t, "2026-12-08T08:01:00Z")).toMatchObject({ charged: true });
});

test("help_session_messages is correct on a long thread and resolves the zone once per call", async () => {
  const t = await thread();
  // 2026-12-07 PST runs 08:00Z on 12-07 to 08:00Z on 12-08. 150 user + 150 assistant messages on 12-07 local,
  // 40 user messages on 12-06 local and 30 on 12-08 local.
  await db.query(
    `insert into chat_messages (thread_id, user_id, role, content, created_at)
     select $1, $2, case when i % 2 = 0 then 'user' else 'assistant' end, 'x',
            timestamptz '2026-12-07T08:00:00Z' + (i * interval '4 minutes')
     from generate_series(0, 299) i`,
    [t, u],
  );
  await db.query(
    `insert into chat_messages (thread_id, user_id, role, content, created_at)
     select $1, $2, 'user', 'x', timestamptz '2026-12-07T07:59:59Z' - (i * interval '1 minute')
     from generate_series(0, 39) i`,
    [t, u],
  );
  await db.query(
    `insert into chat_messages (thread_id, user_id, role, content, created_at)
     select $1, $2, 'user', 'x', timestamptz '2026-12-08T08:00:00Z' + (i * interval '1 minute')
     from generate_series(0, 29) i`,
    [t, u],
  );
  const count = async (now: string) =>
    (await db.query("select help_session_messages($1,$2,$3) n", [u, t, now])).rows[0].n;
  expect(await count("2026-12-07T20:00:00Z")).toBe(150);
  expect(await count("2026-12-07T07:00:00Z")).toBe(40);
  expect(await count("2026-12-08T09:00:00Z")).toBe(30);

  await db.query("begin");
  try {
    await db.query("set local track_functions = 'all'");
    expect(await count("2026-12-07T20:00:00Z")).toBe(150);
    const { rows } = await db.query(
      "select coalesce(sum(calls), 0)::int n from pg_stat_xact_user_functions where funcname = 'student_tz'",
    );
    expect(rows[0].n).toBe(1);
  } finally {
    await db.query("rollback");
  }
});

test("record_ai_message rejects negative tokens", async () => {
  await expect(db.query("select record_ai_message($1,-1,0)", [u])).rejects.toMatchObject({ code: "23514" });
  await expect(db.query("select record_ai_message($1,0,-1)", [u])).rejects.toMatchObject({ code: "23514" });
  expect((await db.query("select record_ai_message($1,0,0) n", [u])).rows[0].n).toBe(1);
});

test("deleting the assignment keeps the thread", async () => {
  const a = await assignment();
  const t = await thread(u, a);
  await db.query("delete from assignments where id=$1", [a]);
  const { rows } = await db.query("select assignment_id from chat_threads where id=$1", [t]);
  expect(rows).toEqual([{ assignment_id: null }]);
});

test("one thread per assignment", async () => {
  const a = await assignment();
  await thread(u, a);
  await expect(thread(u, a)).rejects.toMatchObject({ code: "23505" });
  await thread(u, null);
  await thread(u, null);
});

test("students read only their own threads and messages", async () => {
  const other = await insertUser(db, { timezone: "UTC" });
  const mine = await thread();
  const theirs = await thread(other);
  await message(mine, "user", T1);
  await message(theirs, "user", T1, other);
  await db.query(
    "insert into chat_attachments (thread_id, user_id, media_type, storage_path, size_bytes) values ($1,$2,'image/png','p/1',10)",
    [mine, u],
  );
  await asUser(db, u);
  expect((await db.query("select id from chat_threads")).rows).toEqual([{ id: mine }]);
  expect((await db.query("select thread_id from chat_messages")).rows).toEqual([{ thread_id: mine }]);
  await expect(
    db.query("insert into chat_messages (thread_id, user_id, role, content) values ($1,$2,'user','hi')", [mine, u]),
  ).rejects.toThrow(/permission denied/);
  await expect(db.query("select * from chat_attachments")).rejects.toThrow(/permission denied/);
  await expect(db.query("select * from refund_help_use($1,$2)", [u, mine])).rejects.toThrow(/permission denied/);
  await expect(db.query("select help_session_messages($1,$2)", [u, mine])).rejects.toThrow(/permission denied/);
});

test("help-uploads bucket and materials column exist", async () => {
  const b = await db.query("select public, file_size_limit, allowed_mime_types from storage.buckets where id='help-uploads'");
  expect(b.rows[0].public).toBe(false);
  expect(b.rows[0].file_size_limit).toBe("4194304");
  expect(b.rows[0].allowed_mime_types).toHaveLength(5);
  const c = await db.query(
    "select column_default from information_schema.columns where table_name='classroom_items' and column_name='materials'",
  );
  expect(c.rows[0].column_default).toContain("'[]'");
});

test("FREE_DAILY_HELP_USES drift", () => {
  const dir = path.resolve(import.meta.dirname, "../migrations");
  let last: string | null = null;
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
    for (const m of readFileSync(path.join(dir, f), "utf8").matchAll(/c_limit constant int := (\d+)/g)) last = m[1];
  }
  expect(last).toBe(String(FREE_DAILY_HELP_USES));
});
