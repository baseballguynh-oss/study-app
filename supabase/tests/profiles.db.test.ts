import type pg from "pg";
import { afterEach, expect, test } from "vitest";
import { asService, asUser, freshDb, insertUser } from "../../test/db/helpers";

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
  const own = await db.query("update profiles set display_name='mine' where id=$1", [a]);
  expect(own.rowCount).toBe(1);
  expect((await db.query("select display_name from profiles")).rows).toEqual([{ display_name: "mine" }]);
});

test("a user can update display_name, timezone and email_opt_in on their own profile", async () => {
  db = await freshDb();
  const a = await insertUser(db);
  await asUser(db, a);
  const upd = await db.query(
    "update profiles set display_name='n', timezone='America/Chicago', email_opt_in=false where id=$1",
    [a],
  );
  expect(upd.rowCount).toBe(1);
});

test("a user cannot write onboarded_at, age_confirmed_at or created_at", async () => {
  db = await freshDb();
  const a = await insertUser(db);
  await asUser(db, a);
  for (const col of ["onboarded_at", "age_confirmed_at", "created_at"]) {
    await expect(db.query(`update profiles set ${col} = now() where id=$1`, [a])).rejects.toThrow(
      /permission denied/,
    );
    await db.query("rollback").catch(() => {});
  }
});

test("service role can update onboarded_at", async () => {
  db = await freshDb();
  const a = await insertUser(db);
  await asService(db);
  const upd = await db.query("update profiles set onboarded_at = now() where id=$1", [a]);
  expect(upd.rowCount).toBe(1);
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

test("a student cannot set a display_name over 60 characters or with control characters", async () => {
  db = await freshDb();
  const a = await insertUser(db);
  await asUser(db, a);
  await expect(
    db.query("update profiles set display_name=$1 where id=$2", ["a".repeat(61), a]),
  ).rejects.toThrow(/profiles_display_name_check/);
  await db.query("rollback").catch(() => {});
  await expect(
    db.query("update profiles set display_name=$1 where id=$2", ["a\nb", a]),
  ).rejects.toThrow(/profiles_display_name_check/);
});
