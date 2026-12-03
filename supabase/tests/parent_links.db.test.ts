import type pg from "pg";
import { afterEach, beforeEach, expect, test } from "vitest";
import { asService, asUser, connectSameDb, freshDb, insertUser, resetRole } from "../../test/db/helpers";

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

const call = (c: pg.Client, hash: string) =>
  c.query(
    "select create_pay_link_if_allowed($1,$2,'mom@x.com', now()+interval '7 days', now()-interval '24 hours', 3) id",
    [u, hash],
  );

test("create_pay_link_if_allowed: 5 concurrent calls on separate connections create exactly 3 rows", async () => {
  const conns = await Promise.all(Array.from({ length: 5 }, () => connectSameDb(db)));
  try {
    await Promise.all(conns.map((c) => c.query("set role service_role")));
    const results = await Promise.all(conns.map((c, i) => call(c, `h${i}`)));
    expect(results.filter((r) => r.rows[0].id !== null)).toHaveLength(3);
  } finally {
    await Promise.all(conns.map((c) => c.end()));
  }
  await resetRole(db);
  expect((await db.query("select count(*)::int c from parent_links where kind='pay'")).rows[0].c).toBe(3);
});

test("create_pay_link_if_allowed ignores manage links and old links", async () => {
  await asService(db);
  await insert("m1", "manage");
  await db.query(
    "insert into parent_links(user_id,kind,token_hash,parent_email,expires_at,created_at) values ($1,'pay','old','a@b.com',now(),now()-interval '2 days')",
    [u],
  );
  for (let i = 0; i < 3; i++) expect((await call(db, `n${i}`)).rows[0].id).not.toBeNull();
  expect((await call(db, "n3")).rows[0].id).toBeNull();
});

test("students and anonymous callers cannot execute create_pay_link_if_allowed", async () => {
  for (const role of [u, null]) {
    await asUser(db, role);
    await expect(call(db, "x")).rejects.toThrow(/permission denied/);
  }
});
