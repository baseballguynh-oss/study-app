import type pg from "pg";
import { afterEach, beforeEach, expect, test } from "vitest";
import { asService, asUser, freshDb, insertUser, resetRole } from "../../test/db/helpers";

let db: pg.Client;
let u: string;
beforeEach(async () => {
  db = await freshDb();
  u = await insertUser(db);
  await db.query("insert into subscriptions(user_id,status,stripe_subscription_id) values ($1,'active','sub_1')", [u]);
});
afterEach(async () => {
  await db.end();
});

async function dups(): Promise<string[]> {
  await resetRole(db);
  return (await db.query("select duplicate_subscription_ids d from subscriptions where user_id=$1", [u])).rows[0].d;
}

test("add_duplicate_subscription appends once and is idempotent", async () => {
  await asService(db);
  await db.query("select add_duplicate_subscription($1,'sub_2')", [u]);
  await db.query("select add_duplicate_subscription($1,'sub_2')", [u]);
  await db.query("select add_duplicate_subscription($1,'sub_3')", [u]);
  expect(await dups()).toEqual(["sub_2", "sub_3"]);
});

test("remove_duplicate_subscription removes only that id and tolerates absence", async () => {
  await asService(db);
  await db.query("select add_duplicate_subscription($1,'sub_2')", [u]);
  await db.query("select add_duplicate_subscription($1,'sub_3')", [u]);
  await db.query("select remove_duplicate_subscription($1,'sub_2')", [u]);
  await db.query("select remove_duplicate_subscription($1,'sub_9')", [u]);
  expect(await dups()).toEqual(["sub_3"]);
});

test("students and anonymous callers cannot execute either function", async () => {
  for (const role of [u, null]) {
    await asUser(db, role);
    await expect(db.query("select add_duplicate_subscription($1,'sub_2')", [u])).rejects.toThrow(/permission denied/);
    await expect(db.query("select remove_duplicate_subscription($1,'sub_2')", [u])).rejects.toThrow(/permission denied/);
  }
  expect(await dups()).toEqual([]);
});
