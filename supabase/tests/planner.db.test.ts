import type pg from "pg";
import { afterEach, beforeEach, expect, test } from "vitest";
import { asService, asUser, freshDb, insertUser, resetRole } from "../../test/db/helpers";

let db: pg.Client;
let a: string;
let b: string;
beforeEach(async () => {
  db = await freshDb();
  a = await insertUser(db);
  b = await insertUser(db);
});
afterEach(async () => {
  await db.end();
});

const addTest = (user: string, title = "Bio midterm") =>
  db.query("insert into tests(user_id,title,test_date) values ($1,$2,'2027-01-15') returning id", [user, title]);
const addAssignment = (user: string, title = "Essay") =>
  db.query("insert into assignments(user_id,title,due_at) values ($1,$2,now()+interval '1 day') returning id", [user, title]);

test("a student adds a manual test and reads only their own", async () => {
  await asUser(db, a);
  await addTest(a);
  await asUser(db, b);
  await addTest(b);
  await asUser(db, a);
  const rows = (await db.query("select user_id, status, source from tests")).rows;
  expect(rows).toEqual([{ user_id: a, status: "confirmed", source: "manual" }]);
});

test("a student cannot insert a candidate or a detected test", async () => {
  await asUser(db, a);
  await expect(
    db.query("insert into tests(user_id,title,test_date,status) values ($1,'x','2027-01-15','candidate')", [a]),
  ).rejects.toThrow(/permission denied/);
  await expect(
    db.query("insert into tests(user_id,title,test_date,source) values ($1,'x','2027-01-15','detected')", [a]),
  ).rejects.toThrow(/permission denied/);
});

test("a student can confirm or dismiss but not reset to candidate", async () => {
  await asService(db);
  const id = (
    await db.query(
      "insert into tests(user_id,title,test_date,status,source,confidence) values ($1,'Chem','2027-01-15','candidate','detected',0.8) returning id",
      [a],
    )
  ).rows[0].id;
  await asUser(db, a);
  const r = await db.query("update tests set status='confirmed' where id=$1", [id]);
  expect(r.rowCount).toBe(1);
  await db.query("update tests set status='dismissed' where id=$1", [id]);
  await expect(db.query("update tests set status='candidate' where id=$1", [id])).rejects.toThrow(/row-level security/);
});

test("a student cannot touch another student's rows", async () => {
  await asUser(db, a);
  const tid = (await addTest(a)).rows[0].id;
  const aid = (await addAssignment(a)).rows[0].id;
  await asUser(db, b);
  expect((await db.query("update tests set title='hacked' where id=$1", [tid])).rowCount).toBe(0);
  expect((await db.query("delete from tests where id=$1", [tid])).rowCount).toBe(0);
  expect((await db.query("update assignments set title='hacked' where id=$1", [aid])).rowCount).toBe(0);
  expect((await db.query("delete from assignments where id=$1", [aid])).rowCount).toBe(0);
  await resetRole(db);
  expect((await db.query("select title from tests where id=$1", [tid])).rows[0].title).toBe("Bio midterm");
  expect((await db.query("select title from assignments where id=$1", [aid])).rows[0].title).toBe("Essay");
});

test("a student cannot insert a row for someone else", async () => {
  await asUser(db, b);
  await expect(addTest(a)).rejects.toThrow(/row-level security/);
});

test("a student cannot insert an assignment for someone else", async () => {
  await asUser(db, b);
  await expect(addAssignment(a)).rejects.toThrow(/row-level security/);
});

test("titles are validated", async () => {
  await asUser(db, a);
  await expect(addTest(a, "")).rejects.toThrow(/check constraint/);
  await expect(addTest(a, "x".repeat(121))).rejects.toThrow(/check constraint/);
  await expect(addTest(a, "bad\u0007title")).rejects.toThrow(/check constraint/);
  await expect(addAssignment(a, "")).rejects.toThrow(/check constraint/);
  await expect(addAssignment(a, "x".repeat(201))).rejects.toThrow(/check constraint/);
  await expect(addAssignment(a, "bad\u0007title")).rejects.toThrow(/check constraint/);
  await addTest(a, "x".repeat(120));
  await addAssignment(a, "x".repeat(200));
});

test("course labels are validated", async () => {
  await asUser(db, a);
  await expect(
    db.query("insert into tests(user_id,title,test_date,course_label) values ($1,'t','2027-01-15','')", [a]),
  ).rejects.toThrow(/check constraint/);
  await expect(
    db.query("insert into assignments(user_id,title,due_at,course_label) values ($1,'t',now(),$2)", [a, "x".repeat(81)]),
  ).rejects.toThrow(/check constraint/);
});

test("assignments: mark complete and back", async () => {
  await asUser(db, a);
  const id = (await addAssignment(a)).rows[0].id;
  expect((await db.query("update assignments set completed_at=now() where id=$1", [id])).rowCount).toBe(1);
  expect((await db.query("update assignments set completed_at=null where id=$1", [id])).rowCount).toBe(1);
  await expect(db.query("update assignments set source='classroom' where id=$1", [id])).rejects.toThrow(
    /permission denied/,
  );
});

test("a student cannot rewrite a test's source or confidence", async () => {
  await asUser(db, a);
  const id = (await addTest(a)).rows[0].id;
  await expect(db.query("update tests set source='detected' where id=$1", [id])).rejects.toThrow(/permission denied/);
  await expect(db.query("update tests set confidence=1 where id=$1", [id])).rejects.toThrow(/permission denied/);
});

test("anon sees nothing", async () => {
  await asUser(db, null);
  await expect(db.query("select * from tests")).rejects.toThrow(/permission denied/);
  await expect(db.query("select * from assignments")).rejects.toThrow(/permission denied/);
});

test("confirmed manual-vs-candidate check and confidence range hold for the service role", async () => {
  await asService(db);
  await expect(
    db.query("insert into tests(user_id,title,test_date,source,status) values ($1,'t','2027-01-15','manual','candidate')", [a]),
  ).rejects.toThrow(/check constraint/);
  await expect(
    db.query("insert into tests(user_id,title,test_date,confidence) values ($1,'t','2027-01-15',1.5)", [a]),
  ).rejects.toThrow(/check constraint/);
});

test("updated_at moves on update", async () => {
  await asUser(db, a);
  const id = (await addTest(a)).rows[0].id;
  await resetRole(db);
  await db.query("update tests set updated_at = now() - interval '1 hour' where id=$1", [id]);
  const before = (await db.query("select updated_at from tests where id=$1", [id])).rows[0].updated_at;
  await asUser(db, a);
  await db.query("update tests set title='Renamed' where id=$1", [id]);
  await resetRole(db);
  const after = (await db.query("select updated_at from tests where id=$1", [id])).rows[0].updated_at;
  expect(after.getTime()).toBeGreaterThan(before.getTime());
});
