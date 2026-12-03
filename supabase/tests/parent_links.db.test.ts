import type pg from "pg";
import { afterEach, beforeEach, expect, test } from "vitest";
import { asService, asUser, freshDb, insertUser, resetRole } from "../../test/db/helpers";

let db: pg.Client;
let u: string;
beforeEach(async () => {
  db = await freshDb();
  u = await insertUser(db);
});
afterEach(async () => {
  await db.end();
});

const insert = (hash: string, kind = "pay") =>
  db.query(
    "insert into parent_links(user_id,kind,token_hash,parent_email,expires_at) values ($1,$2,$3,'mom@x.com',now()+interval '7 days')",
    [u, kind, hash],
  );

test("service role can insert and token_hash is unique", async () => {
  await asService(db);
  await insert("h1");
  await expect(insert("h1")).rejects.toThrow(/duplicate key|unique/);
});

test("kind must be pay or manage", async () => {
  await asService(db);
  await expect(insert("h2", "other")).rejects.toThrow(/check/);
});

test("students and anonymous callers cannot select or insert", async () => {
  await asService(db);
  await insert("h1");
  for (const role of [u, null]) {
    await asUser(db, role);
    await expect(db.query("select * from parent_links")).rejects.toThrow(/permission denied/);
    await expect(insert("h3")).rejects.toThrow(/permission denied/);
  }
  await resetRole(db);
  expect((await db.query("select count(*)::int c from parent_links")).rows[0].c).toBe(1);
});

test("links are deleted with the user", async () => {
  await asService(db);
  await insert("h1");
  await resetRole(db);
  await db.query("delete from auth.users where id=$1", [u]);
  expect((await db.query("select count(*)::int c from parent_links")).rows[0].c).toBe(0);
});
