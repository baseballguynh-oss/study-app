import type pg from "pg";
import { afterEach, beforeEach, expect, test } from "vitest";
import { asService, asUser, connectSameDb, freshDb, insertUser, resetRole } from "../../test/db/helpers";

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

async function makeDeck(owner: string, testId: string | null = null): Promise<string> {
  await asUser(db, owner);
  const { rows } = await db.query<{ id: string }>(
    "insert into decks(user_id,title,test_id) values ($1,'Bio',$2) returning id",
    [owner, testId],
  );
  return rows[0].id;
}

async function makeCard(owner: string, deck: string): Promise<string> {
  await asUser(db, owner);
  const { rows } = await db.query<{ id: string }>(
    "insert into cards(deck_id,user_id,front,back) values ($1,$2,'Q','A') returning id",
    [deck, owner],
  );
  return rows[0].id;
}

const NEXT = {
  due: "2030-01-01T00:00:00Z",
  stability: 2.5,
  difficulty: 5.1,
  scheduled_days: 0,
  learning_steps: 1,
  reps: 1,
  lapses: 0,
  state: 1,
  last_review: "2029-12-31T23:50:00Z",
};
const LOG = {
  rating: 3,
  state: 0,
  due: "2029-12-31T23:50:00Z",
  stability: 0,
  difficulty: 0,
  scheduled_days: 0,
  learning_steps: 0,
  reviewed_at: "2029-12-31T23:50:00Z",
};

const record = (c: pg.Client, user: string, card: string, expected = 0, next: object = NEXT) =>
  c.query("select record_review($1,$2,$3,$4::jsonb,$5::jsonb) r", [
    user,
    card,
    expected,
    JSON.stringify(next),
    JSON.stringify(LOG),
  ]);

test("new card defaults are an FSRS new card", async () => {
  const card = await makeCard(a, await makeDeck(a));
  const { rows } = await db.query(
    "select state, reps, stability, abs(extract(epoch from now() - due)) as skew from cards where id=$1",
    [card],
  );
  expect(rows[0].state).toBe(0);
  expect(rows[0].reps).toBe(0);
  expect(rows[0].stability).toBe(0);
  expect(Number(rows[0].skew)).toBeLessThan(5);
});

test("a student cannot add a card to another student's deck", async () => {
  const deck = await makeDeck(a);
  await asUser(db, b);
  await expect(
    db.query("insert into cards(deck_id,user_id,front,back) values ($1,$2,'Q','A')", [deck, b]),
  ).rejects.toThrow(/row-level security/);
});

test("a student cannot link a deck to another student's test", async () => {
  await resetRole(db);
  const { rows } = await db.query<{ id: string }>(
    "insert into tests(user_id,title,test_date) values ($1,'Final','2030-01-01') returning id",
    [a],
  );
  await asUser(db, b);
  await expect(
    db.query("insert into decks(user_id,title,test_id) values ($1,'Mine',$2)", [b, rows[0].id]),
  ).rejects.toThrow(/row-level security/);
});

test("students cannot write schedule fields or logs directly", async () => {
  const card = await makeCard(a, await makeDeck(a));
  await expect(db.query("update cards set due=now() where id=$1", [card])).rejects.toThrow(/permission denied/);
  await expect(
    db.query(
      "insert into review_logs(card_id,user_id,rating,state,due,stability,difficulty,scheduled_days,learning_steps,reviewed_at) values ($1,$2,3,0,now(),0,0,0,0,now())",
      [card, a],
    ),
  ).rejects.toThrow(/permission denied/);
  await expect(record(db, a, card)).rejects.toThrow(/permission denied/);
});

test("record_review advances once and logs once", async () => {
  const card = await makeCard(a, await makeDeck(a));
  await asService(db);
  expect((await record(db, a, card)).rows[0].r).toBe("recorded");
  const c = (await db.query("select reps, due, state from cards where id=$1", [card])).rows[0];
  expect(c.reps).toBe(1);
  expect(c.state).toBe(1);
  expect(new Date(c.due).toISOString()).toBe("2030-01-01T00:00:00.000Z");
  expect((await db.query("select count(*)::int c from review_logs where card_id=$1", [card])).rows[0].c).toBe(1);
});

test("a second grade with the same expected reps is stale", async () => {
  const card = await makeCard(a, await makeDeck(a));
  await asService(db);
  await record(db, a, card);
  expect((await record(db, a, card)).rows[0].r).toBe("stale");
  expect((await db.query("select count(*)::int c from review_logs")).rows[0].c).toBe(1);
});

test("concurrent grades: exactly one wins", async () => {
  const card = await makeCard(a, await makeDeck(a));
  const conns = await Promise.all([connectSameDb(db), connectSameDb(db)]);
  try {
    await Promise.all(conns.map((c) => c.query("set role service_role")));
    const results = await Promise.all(conns.map((c) => record(c, a, card)));
    expect(results.map((r) => r.rows[0].r).sort()).toEqual(["recorded", "stale"]);
  } finally {
    await Promise.all(conns.map((c) => c.end()));
  }
  await resetRole(db);
  expect((await db.query("select count(*)::int c from review_logs")).rows[0].c).toBe(1);
  expect((await db.query("select reps from cards where id=$1", [card])).rows[0].reps).toBe(1);
});

test("record_review rejects another student's card", async () => {
  const card = await makeCard(a, await makeDeck(a));
  await asService(db);
  expect((await record(db, b, card)).rows[0].r).toBe("not_found");
  const c = (await db.query("select reps, state from cards where id=$1", [card])).rows[0];
  expect(c.reps).toBe(0);
  expect(c.state).toBe(0);
  expect((await db.query("select count(*)::int c from review_logs")).rows[0].c).toBe(0);
});

test("record_review rejects a reps jump", async () => {
  const card = await makeCard(a, await makeDeck(a));
  await asService(db);
  await expect(record(db, a, card, 0, { ...NEXT, reps: 5 })).rejects.toThrow(/reps/);
});

test("deleting a test keeps its deck", async () => {
  await resetRole(db);
  const { rows } = await db.query<{ id: string }>(
    "insert into tests(user_id,title,test_date) values ($1,'Final','2030-01-01') returning id",
    [a],
  );
  const deck = await makeDeck(a, rows[0].id);
  await asUser(db, a);
  await db.query("delete from tests where id=$1", [rows[0].id]);
  await resetRole(db);
  expect((await db.query("select test_id from decks where id=$1", [deck])).rows[0].test_id).toBeNull();
});

test("a student cannot re-link their own deck to another student's test", async () => {
  await resetRole(db);
  const { rows } = await db.query<{ id: string }>(
    "insert into tests(user_id,title,test_date) values ($1,'Final','2030-01-01') returning id",
    [a],
  );
  const deck = await makeDeck(b);
  await asUser(db, b);
  await expect(db.query("update decks set test_id=$1 where id=$2", [rows[0].id, deck])).rejects.toThrow(
    /row-level security/,
  );
  await resetRole(db);
  expect((await db.query("select test_id from decks where id=$1", [deck])).rows[0].test_id).toBeNull();
});

test("a student cannot read, change or delete another student's deck, card or logs", async () => {
  const deck = await makeDeck(a);
  const card = await makeCard(a, deck);
  await asService(db);
  await record(db, a, card);

  await asUser(db, b);
  expect((await db.query("select 1 from decks where id=$1", [deck])).rowCount).toBe(0);
  expect((await db.query("select 1 from cards where id=$1", [card])).rowCount).toBe(0);
  expect((await db.query("select 1 from review_logs where card_id=$1", [card])).rowCount).toBe(0);
  expect((await db.query("update decks set title='Hacked' where id=$1", [deck])).rowCount).toBe(0);
  expect((await db.query("update cards set front='Hacked' where id=$1", [card])).rowCount).toBe(0);
  expect((await db.query("delete from cards where id=$1", [card])).rowCount).toBe(0);
  expect((await db.query("delete from decks where id=$1", [deck])).rowCount).toBe(0);

  await resetRole(db);
  expect((await db.query("select title from decks where id=$1", [deck])).rows[0].title).toBe("Bio");
  expect((await db.query("select front from cards where id=$1", [card])).rows[0].front).toBe("Q");
  expect((await db.query("select count(*)::int c from review_logs where card_id=$1", [card])).rows[0].c).toBe(1);
});

test("anon cannot touch decks, cards or review logs", async () => {
  await asUser(db, null);
  for (const table of ["decks", "cards", "review_logs"]) {
    await expect(db.query(`select * from ${table}`)).rejects.toThrow(/permission denied/);
  }
  await expect(db.query("insert into decks(user_id,title) values ($1,'x')", [a])).rejects.toThrow(/permission denied/);
});

test("deleting a deck removes its cards and logs", async () => {
  const deck = await makeDeck(a);
  const card = await makeCard(a, deck);
  await asService(db);
  await record(db, a, card);
  await asUser(db, a);
  await db.query("delete from decks where id=$1", [deck]);
  await resetRole(db);
  expect((await db.query("select count(*)::int c from cards")).rows[0].c).toBe(0);
  expect((await db.query("select count(*)::int c from review_logs")).rows[0].c).toBe(0);
});

test("card text allows newlines, CR and tabs but not other control characters", async () => {
  const deck = await makeDeck(a);
  const ins = (front: string) =>
    db.query("insert into cards(deck_id,user_id,front,back) values ($1,$2,$3,'A')", [deck, a, front]);
  await ins("line1\r\nline2\ttabbed");
  for (const bad of ["bad\u0001char", "bell\u0007", "vt\u000b", "del\u007f", "nel\u0085", "c1\u009f"]) {
    await expect(ins(bad)).rejects.toThrow(/check/);
  }
  await expect(ins("   ")).rejects.toThrow(/check/);
});

test("students and anon cannot touch the review_logs sequence", async () => {
  for (const role of [a, null]) {
    await asUser(db, role);
    await expect(db.query("select nextval('public.review_logs_id_seq')")).rejects.toThrow(/permission denied/);
    await expect(db.query("select setval('public.review_logs_id_seq', 9223372036854775807)")).rejects.toThrow(
      /permission denied/,
    );
  }
});

test("record_review rejects p_next without a reps key", async () => {
  const card = await makeCard(a, await makeDeck(a));
  await asService(db);
  const { reps: _reps, ...noReps } = NEXT;
  await expect(record(db, a, card, 0, noReps)).rejects.toThrow(/invalid reps/);
});

test("concurrent grade waits on the row lock, then is stale", async () => {
  const card = await makeCard(a, await makeDeck(a));
  const [c1, c2] = await Promise.all([connectSameDb(db), connectSameDb(db)]);
  try {
    await Promise.all([c1, c2].map((c) => c.query("set role service_role")));
    const pid2 = (await c2.query("select pg_backend_pid() p")).rows[0].p;
    await c1.query("begin");
    expect((await record(c1, a, card)).rows[0].r).toBe("recorded");
    const second = record(c2, a, card);
    await resetRole(db); // superuser, so pg_stat_activity shows other backends' wait events
    let waiting = false;
    for (let i = 0; i < 60 && !waiting; i++) {
      const { rows } = await db.query(
        "select 1 from pg_stat_activity where pid=$1 and wait_event_type='Lock'",
        [pid2],
      );
      waiting = rows.length > 0;
      if (!waiting) await new Promise((r) => setTimeout(r, 50));
    }
    expect(waiting).toBe(true);
    await c1.query("commit");
    expect((await second).rows[0].r).toBe("stale");
  } finally {
    await Promise.all([c1, c2].map((c) => c.end()));
  }
  await resetRole(db);
  expect((await db.query("select count(*)::int c from review_logs")).rows[0].c).toBe(1);
});
