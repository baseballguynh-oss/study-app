import type pg from "pg";
import { afterEach, expect, test } from "vitest";
import { asUser, freshDb, insertUser } from "../../test/db/helpers";

let db: pg.Client | undefined;
afterEach(async () => {
  await db?.end();
  db = undefined;
});

test("is_premium mirrors the TS rule for every status", async () => {
  db = await freshDb();
  for (const [status, want] of [
    ["active", true],
    ["trialing", true],
    ["past_due", true],
    ["unpaid", false],
    ["canceled", false],
  ] as const) {
    const u = await insertUser(db);
    await db.query("insert into subscriptions(user_id,status) values ($1,$2)", [u, status]);
    expect((await db.query("select is_premium($1) p", [u])).rows[0].p).toBe(want);
  }
});

test("no subscription row means not premium", async () => {
  db = await freshDb();
  const u = await insertUser(db);
  expect((await db.query("select is_premium($1) p", [u])).rows[0].p).toBe(false);
});

test("a student can read their own subscription but cannot write it", async () => {
  db = await freshDb();
  const u = await insertUser(db);
  await db.query("insert into subscriptions(user_id,status) values ($1,'canceled')", [u]);
  await asUser(db, u);
  expect((await db.query("select status from subscriptions")).rows).toEqual([{ status: "canceled" }]);
  await expect(db.query("update subscriptions set status='active'")).rejects.toThrow(/permission denied/);
});

test("students cannot read stripe_events", async () => {
  db = await freshDb();
  const u = await insertUser(db);
  await asUser(db, u);
  await expect(db.query("select * from stripe_events")).rejects.toThrow(/permission denied/);
});

test("students cannot call is_premium to probe other users", async () => {
  db = await freshDb();
  const u = await insertUser(db);
  const other = await insertUser(db);
  await asUser(db, u);
  await expect(db.query("select is_premium($1) p", [other])).rejects.toThrow(/permission denied/);
});
