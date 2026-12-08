import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterEach, beforeEach, expect, test } from "vitest";
import { asService, asUser, connectSameDb, freshDb, insertUser, resetRole } from "../../test/db/helpers";

const uuid = () => randomUUID();
let db: pg.Client;
let u: string;
const extra: pg.Client[] = [];

beforeEach(async () => {
  db = await freshDb();
  u = await insertUser(db, { timezone: "America/Los_Angeles" });
});
afterEach(async () => {
  await Promise.all(extra.splice(0).map((c) => c.end()));
  await db.end();
});

async function ensureThread(user: string, thread: string) {
  await db.query("insert into chat_threads (id, user_id, mode, title) values ($1,$2,'guide','t') on conflict do nothing", [
    thread,
    user,
  ]);
}

async function call(user: string, thread: string, now: string) {
  await ensureThread(user, thread);
  const { rows } = await db.query("select * from consume_help_use($1,$2,$3)", [user, thread, now]);
  return rows[0] as { allowed: boolean; charged: boolean; remaining: number | null; resets_at: Date };
}

test("free user: 3 different threads allowed, 4th denied", async () => {
  const r = [];
  for (let i = 0; i < 4; i++) r.push(await call(u, uuid(), "2026-12-03T18:00:00Z"));
  expect(r.map((x) => [x.allowed, x.charged, x.remaining])).toEqual([
    [true, true, 2],
    [true, true, 1],
    [true, true, 0],
    [false, false, 0],
  ]);
});

test("same thread again the same local day is free", async () => {
  const t = uuid();
  await call(u, t, "2026-12-03T18:00:00Z");
  expect(await call(u, t, "2026-12-03T23:00:00Z")).toMatchObject({ allowed: true, charged: false, remaining: 2 });
});

test("same thread on the next local day costs a use", async () => {
  const t = uuid();
  await call(u, t, "2026-12-03T18:00:00Z");
  expect(await call(u, t, "2026-12-04T18:00:00Z")).toMatchObject({ allowed: true, charged: true, remaining: 2 });
});

test("day boundary is the student's local midnight, not UTC", async () => {
  // 07:30Z Dec 4 is still Dec 3 23:30 in Los Angeles
  for (let i = 0; i < 3; i++) await call(u, uuid(), "2026-12-03T18:00:00Z");
  expect((await call(u, uuid(), "2026-12-04T07:30:00Z")).allowed).toBe(false);
  expect((await call(u, uuid(), "2026-12-04T08:00:00Z")).allowed).toBe(true); // 00:00 PST Dec 4
});

test("resets_at is the next local midnight", async () => {
  expect((await call(u, uuid(), "2026-12-03T18:00:00Z")).resets_at.toISOString()).toBe("2026-12-04T08:00:00.000Z");
});

test("resets_at is the true next local midnight on DST-change days", async () => {
  // US spring forward 2027-03-14: local day is 23h long; next midnight is 07:00Z (PDT, UTC-7)
  expect((await call(u, uuid(), "2027-03-14T18:00:00Z")).resets_at.toISOString()).toBe("2027-03-15T07:00:00.000Z");
  // US fall back 2027-11-07: local day is 25h long; next midnight is 08:00Z (PST, UTC-8)
  expect((await call(u, uuid(), "2027-11-07T18:00:00Z")).resets_at.toISOString()).toBe("2027-11-08T08:00:00.000Z");
});

test("premium is always allowed, never charged, remaining null", async () => {
  await db.query("insert into subscriptions(user_id,status) values ($1,'active')", [u]);
  for (let i = 0; i < 5; i++)
    expect(await call(u, uuid(), "2026-12-03T18:00:00Z")).toMatchObject({
      allowed: true,
      charged: false,
      remaining: null,
    });
});

test("missing or invalid time zone falls back to UTC days", async () => {
  const v = await insertUser(db, { timezone: null });
  const w = await insertUser(db, { timezone: "Mars/Olympus" });
  for (const x of [v, w])
    expect((await call(x, uuid(), "2026-12-03T23:59:00Z")).resets_at.toISOString()).toBe("2026-12-04T00:00:00.000Z");
});

test('a "+01:00" time zone (valid in the app, not a Postgres zone name) falls back to UTC days', async () => {
  const v = await insertUser(db, { timezone: "+01:00" });
  expect((await call(v, uuid(), "2026-12-03T23:59:00Z")).resets_at.toISOString()).toBe("2026-12-04T00:00:00.000Z");
});

test('a lowercase "america/new_york" resolves to the real zone (case-insensitive match)', async () => {
  const v = await insertUser(db, { timezone: "america/new_york" });
  // New York midnight Dec 4 = 05:00Z
  expect((await call(v, uuid(), "2026-12-03T18:00:00Z")).resets_at.toISOString()).toBe("2026-12-04T05:00:00.000Z");
});

test("20 concurrent calls on separate connections allow exactly 3", async () => {
  const clients = await Promise.all(Array.from({ length: 20 }, () => connectSameDb(db)));
  extra.push(...clients);
  const threads = clients.map(() => uuid());
  for (const t of threads) await ensureThread(u, t);
  const res = await Promise.all(
    clients.map((c, i) => c.query("select * from consume_help_use($1,$2,$3)", [u, threads[i], "2026-12-03T18:00:00Z"])),
  );
  expect(res.filter((r) => r.rows[0].allowed).length).toBe(3);
  expect(res.filter((r) => r.rows[0].charged).length).toBe(3);
  expect(res.every((r) => r.rows[0].remaining >= 0)).toBe(true);
  expect((await db.query("select uses_consumed from daily_usage where user_id=$1", [u])).rows).toEqual([
    { uses_consumed: 3 },
  ]);
});

test("20 concurrent calls on the same thread charge exactly once", async () => {
  const clients = await Promise.all(Array.from({ length: 20 }, () => connectSameDb(db)));
  extra.push(...clients);
  const t = uuid();
  await ensureThread(u, t);
  const res = await Promise.all(
    clients.map((c) => c.query("select * from consume_help_use($1,$2,$3)", [u, t, "2026-12-03T18:00:00Z"])),
  );
  expect(res.filter((r) => r.rows[0].charged).length).toBe(1);
  expect(res.every((r) => r.rows[0].allowed)).toBe(true);
});

test("user B cannot use (or free-ride on) user A's thread", async () => {
  const b = await insertUser(db, { timezone: "UTC" });
  const t = uuid();
  await call(u, t, "2026-12-03T18:00:00Z");
  await expect(db.query("select * from consume_help_use($1,$2,$3)", [b, t, "2026-12-03T18:00:00Z"])).rejects.toThrow(
    /THREAD_NOT_FOUND/,
  );
});

test("authenticated students cannot call the usage functions", async () => {
  await asUser(db, u);
  await expect(db.query("select * from consume_help_use($1,$2)", [u, uuid()])).rejects.toThrow(/permission denied/);
  await expect(db.query("select record_ai_message($1,1,1)", [u])).rejects.toThrow(/permission denied/);
  await expect(db.query("select ai_messages_today($1)", [u])).rejects.toThrow(/permission denied/);
});

test("anon cannot call the usage functions", async () => {
  await asUser(db, null);
  await expect(db.query("select * from consume_help_use($1,$2)", [u, uuid()])).rejects.toThrow(/permission denied/);
  await expect(db.query("select record_ai_message($1,1,1)", [u])).rejects.toThrow(/permission denied/);
  await expect(db.query("select ai_messages_today($1)", [u])).rejects.toThrow(/permission denied/);
});

test("service_role can call consume_help_use (is_premium runs as the definer)", async () => {
  await db.query("insert into subscriptions(user_id,status) values ($1,'active')", [u]);
  await asService(db);
  const t = uuid();
  await resetRole(db);
  await ensureThread(u, t);
  await asService(db);
  const { rows } = await db.query("select * from consume_help_use($1,$2)", [u, t]);
  expect(rows[0]).toMatchObject({ allowed: true, charged: false, remaining: null });
  await resetRole(db);
});

test("students can read only their own daily_usage and cannot write any usage table", async () => {
  const other = await insertUser(db, { timezone: "UTC" });
  await call(u, uuid(), "2026-12-03T18:00:00Z");
  await call(other, uuid(), "2026-12-03T18:00:00Z");
  await db.query("select record_ai_message($1,1,1)", [u]);
  await asUser(db, u);
  const { rows } = await db.query("select user_id, uses_consumed from daily_usage");
  expect(rows).toEqual([{ user_id: u, uses_consumed: 1 }]);
  await expect(db.query("update daily_usage set uses_consumed = 0")).rejects.toThrow(/permission denied/);
  await expect(db.query("insert into daily_usage(user_id, local_date) values ($1,'2026-01-01')", [u])).rejects.toThrow(
    /permission denied/,
  );
  await expect(db.query("delete from daily_usage")).rejects.toThrow(/permission denied/);
  await expect(db.query("select * from help_use_grants")).rejects.toThrow(/permission denied/);
  await expect(db.query("select * from ai_usage")).rejects.toThrow(/permission denied/);
  await asUser(db, null);
  await expect(db.query("select * from daily_usage")).rejects.toThrow(/permission denied/);
});

test("record_ai_message counts messages per UTC day", async () => {
  await db.query("select record_ai_message($1,10,20,'2026-12-03T10:00:00Z')", [u]);
  expect((await db.query("select record_ai_message($1,1,1,'2026-12-03T22:00:00Z') n", [u])).rows[0].n).toBe(2);
  expect((await db.query("select ai_messages_today($1,'2026-12-03T23:00:00Z') n", [u])).rows[0].n).toBe(2);
  expect((await db.query("select ai_messages_today($1,'2026-12-04T01:00:00Z') n", [u])).rows[0].n).toBe(0);
  expect((await db.query("select input_tokens, output_tokens from ai_usage where user_id=$1", [u])).rows[0]).toEqual({
    input_tokens: "11",
    output_tokens: "21",
  });
});
