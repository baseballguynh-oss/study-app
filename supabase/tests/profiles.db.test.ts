import type pg from "pg";
import { afterEach, expect, test } from "vitest";
import { asUser, freshDb, insertUser } from "../../test/db/helpers";

let db: pg.Client | undefined;
afterEach(async () => {
  await db?.end();
  db = undefined;
});

test("creating an auth user creates a profile with email_opt_in true", async () => {
  db = await freshDb();
  const id = await insertUser(db);
  const { rows } = await db.query("select email_opt_in, onboarded_at from profiles where id=$1", [id]);
  expect(rows).toEqual([{ email_opt_in: true, onboarded_at: null }]);
});

test("a user can read and update only their own profile", async () => {
  db = await freshDb();
  const a = await insertUser(db);
  const b = await insertUser(db);
  await asUser(db, a);
  expect((await db.query("select id from profiles")).rows).toEqual([{ id: a }]);
  const upd = await db.query("update profiles set display_name='x' where id=$1", [b]);
  expect(upd.rowCount).toBe(0);
});

test("anon cannot read profiles", async () => {
  db = await freshDb();
  await insertUser(db);
  await asUser(db, null);
  expect((await db.query("select * from profiles")).rows).toEqual([]);
});

test("authenticated users cannot insert or delete profiles", async () => {
  db = await freshDb();
  const a = await insertUser(db);
  await asUser(db, a);
  await expect(db.query("delete from profiles where id=$1", [a])).rejects.toThrow(/permission denied/);
  await expect(db.query("insert into profiles (id) values (gen_random_uuid())")).rejects.toThrow(
    /permission denied/,
  );
});
