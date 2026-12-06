import { randomUUID } from "node:crypto";
import type pg from "pg";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { asService, asUser, connectSameDb, freshDb, insertUser, resetRole } from "../../test/db/helpers";

let db: pg.Client;
let a: string;
let b: string;
const extra: pg.Client[] = [];

beforeEach(async () => {
  db = await freshDb();
  a = await insertUser(db);
  b = await insertUser(db);
});
afterEach(async () => {
  await Promise.all(extra.splice(0).map((c) => c.end()));
  await db.end();
});

const NOW = "2026-12-05T12:00:00Z";
const at = (iso: string, plusMinutes: number) => new Date(Date.parse(iso) + plusMinutes * 60_000).toISOString();

async function addConnection(
  user: string,
  opts: { lastSyncedAt?: string | null; syncStartedAt?: string | null; status?: string } = {},
) {
  await db.query(
    "insert into google_connections(user_id, encrypted_refresh_token, scopes, status, last_synced_at, sync_started_at) values ($1,'v1.iv.tag.ct',$2,$3,$4,$5)",
    [user, ["classroom.courses.readonly"], opts.status ?? "active", opts.lastSyncedAt ?? null, opts.syncStartedAt ?? null],
  );
}

async function addCourse(user: string, name = "Biology") {
  const { rows } = await db.query<{ id: string }>(
    "insert into courses(user_id, classroom_id, name) values ($1,$2,$3) returning id",
    [user, randomUUID(), name],
  );
  return rows[0].id;
}

async function addItem(user: string, courseId: string, title = "Unit 3 test Friday") {
  const { rows } = await db.query<{ id: string }>(
    "insert into classroom_items(user_id, course_id, classroom_id, kind, title, posted_at, content_hash) values ($1,$2,$3,'announcement',$4,now(),'h') returning id",
    [user, courseId, randomUUID(), title],
  );
  return rows[0].id;
}

async function addClassroomAssignment(user: string) {
  const courseId = await addCourse(user);
  const itemId = await addItem(user, courseId, "Essay");
  const { rows } = await db.query<{ id: string }>(
    "insert into assignments(user_id,title,due_at,course_label,source,course_id,source_item_id) values ($1,'Essay','2026-12-10T12:00:00Z','Biology','classroom',$2,$3) returning id",
    [user, courseId, itemId],
  );
  return { id: rows[0].id, courseId, itemId };
}

describe("google_connections", () => {
  test("a student reads their own status but never the token, and cannot write", async () => {
    await addConnection(a, { lastSyncedAt: NOW });
    await addConnection(b);
    await asUser(db, a);
    const { rows } = await db.query("select user_id, status, last_synced_at from google_connections");
    expect(rows).toEqual([{ user_id: a, status: "active", last_synced_at: new Date(NOW) }]);
    await expect(db.query("select encrypted_refresh_token from google_connections")).rejects.toMatchObject({
      code: "42501",
    });
    await expect(db.query("select * from google_connections")).rejects.toMatchObject({ code: "42501" });
    await expect(
      db.query("insert into google_connections(user_id, encrypted_refresh_token, scopes) values ($1,'x','{}')", [a]),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(db.query("update google_connections set status='needs_reconnect'")).rejects.toMatchObject({
      code: "42501",
    });
    await expect(db.query("delete from google_connections")).rejects.toMatchObject({ code: "42501" });
    await asUser(db, null);
    await expect(db.query("select status from google_connections")).rejects.toMatchObject({ code: "42501" });
  });

  test("status and last_error are validated", async () => {
    await expect(addConnection(a, { status: "broken" })).rejects.toThrow(/check constraint/);
    await addConnection(a);
    await expect(db.query("update google_connections set last_error='has space' where user_id=$1", [a])).rejects.toThrow(
      /check constraint/,
    );
    await db.query("update google_connections set last_error='invalid_grant' where user_id=$1", [a]);
  });
});

describe("courses and classroom_items", () => {
  test("a student sees only their own, through select-only column grants", async () => {
    const ca = await addCourse(a, "Bio");
    const cb = await addCourse(b, "Chem");
    await addItem(a, ca, "A item");
    await addItem(b, cb, "B item");
    await asUser(db, a);
    expect((await db.query("select id, name, active from courses")).rows).toEqual([{ id: ca, name: "Bio", active: true }]);
    const items = (await db.query("select id, course_id, kind, title, due_at, posted_at, link from classroom_items")).rows;
    expect(items.map((r) => [r.course_id, r.title])).toEqual([[ca, "A item"]]);
    await expect(db.query("select body from classroom_items")).rejects.toMatchObject({ code: "42501" });
    await expect(db.query("select content_hash from classroom_items")).rejects.toMatchObject({ code: "42501" });
    await expect(db.query("select classroom_id from courses")).rejects.toMatchObject({ code: "42501" });
    await expect(
      db.query("insert into courses(user_id, classroom_id, name) values ($1,'c','n')", [a]),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(db.query("update courses set name='x'")).rejects.toMatchObject({ code: "42501" });
    await expect(db.query("delete from courses")).rejects.toMatchObject({ code: "42501" });
    await expect(db.query("delete from classroom_items")).rejects.toMatchObject({ code: "42501" });
    await asUser(db, null);
    await expect(db.query("select id from courses")).rejects.toMatchObject({ code: "42501" });
    await expect(db.query("select id from classroom_items")).rejects.toMatchObject({ code: "42501" });
  });

  test("courses and items are unique per user and classroom id; checks hold", async () => {
    const c = await addCourse(a);
    const cid = (await db.query("select classroom_id from courses where id=$1", [c])).rows[0].classroom_id;
    await expect(
      db.query("insert into courses(user_id, classroom_id, name) values ($1,$2,'dup')", [a, cid]),
    ).rejects.toThrow(/unique/);
    await db.query("insert into courses(user_id, classroom_id, name) values ($1,$2,'other user')", [b, cid]);
    await expect(db.query("insert into courses(user_id, classroom_id, name) values ($1,'z','')", [a])).rejects.toThrow(
      /check constraint/,
    );
    const ins = (kind: string, classroomId: string) =>
      db.query(
        "insert into classroom_items(user_id, course_id, classroom_id, kind, title, posted_at, content_hash) values ($1,$2,$3,$4,'t',now(),'h')",
        [a, c, classroomId, kind],
      );
    await ins("coursework", "1");
    await ins("announcement", "1");
    await expect(ins("coursework", "1")).rejects.toThrow(/unique/);
    await expect(ins("material", "2")).rejects.toThrow(/check constraint/);
    const row = (await db.query("select body, parse_status, parse_attempts, parsed_hash from classroom_items limit 1")).rows[0];
    expect(row).toEqual({ body: "", parse_status: "pending", parse_attempts: 0, parsed_hash: null });
  });
});

describe("synced assignments and detected tests", () => {
  test("a student cannot edit the synced fields of a classroom assignment", async () => {
    const { id } = await addClassroomAssignment(a);
    await asUser(db, a);
    for (const set of ["title='Hacked'", "due_at=now()", "course_label='Other'", "course_label=null"]) {
      await expect(db.query(`update assignments set ${set} where id=$1`, [id])).rejects.toMatchObject({
        code: "42501",
        message: expect.stringMatching(/synced/),
      });
    }
    expect((await db.query("update assignments set completed_at=now() where id=$1", [id])).rowCount).toBe(1);
    expect((await db.query("update assignments set hidden_at=now() where id=$1", [id])).rowCount).toBe(1);
    expect((await db.query("update assignments set hidden_at=null, completed_at=null where id=$1", [id])).rowCount).toBe(1);
  });

  test("manual assignments stay fully editable; the service role can change everything", async () => {
    await asUser(db, a);
    const manual = (
      await db.query("insert into assignments(user_id,title,due_at) values ($1,'Mine',now()) returning id", [a])
    ).rows[0].id;
    expect(
      (await db.query("update assignments set title='Renamed', due_at=now(), course_label='Bio', hidden_at=now() where id=$1", [manual]))
        .rowCount,
    ).toBe(1);
    await resetRole(db);
    const { id, courseId } = await addClassroomAssignment(a);
    await asService(db);
    expect(
      (
        await db.query(
          "update assignments set title='Updated', due_at=now(), course_label='Chem', course_id=null, source_item_id=null where id=$1",
          [id],
        )
      ).rowCount,
    ).toBe(1);
    await db.query("update assignments set course_id=$2 where id=$1", [id, courseId]);
  });

  test("a student cannot delete synced or detected rows but can delete manual ones", async () => {
    const { id: synced } = await addClassroomAssignment(a);
    const detected = (
      await db.query(
        "insert into tests(user_id,title,test_date,status,source,confidence) values ($1,'Unit 3','2026-12-12','candidate','detected',0.9) returning id",
        [a],
      )
    ).rows[0].id;
    await asUser(db, a);
    expect((await db.query("delete from assignments where id=$1", [synced])).rowCount).toBe(0);
    expect((await db.query("delete from tests where id=$1", [detected])).rowCount).toBe(0);
    const mt = (await db.query("insert into tests(user_id,title,test_date) values ($1,'Quiz','2026-12-20') returning id", [a]))
      .rows[0].id;
    const ma = (await db.query("insert into assignments(user_id,title,due_at) values ($1,'HW',now()) returning id", [a]))
      .rows[0].id;
    expect((await db.query("delete from tests where id=$1", [mt])).rowCount).toBe(1);
    expect((await db.query("delete from assignments where id=$1", [ma])).rowCount).toBe(1);
  });

  test("a student cannot insert or update the sync-owned columns", async () => {
    const { courseId, itemId, id } = await addClassroomAssignment(a);
    const t = (await db.query("insert into tests(user_id,title,test_date) values ($1,'Quiz','2026-12-20') returning id", [a]))
      .rows[0].id;
    await asUser(db, a);
    const cases: [string, unknown][] = [
      ["source", "classroom"],
      ["course_id", courseId],
      ["source_item_id", itemId],
      ["hidden_at", new Date().toISOString()],
    ];
    for (const [col, val] of cases) {
      await expect(
        db.query(`insert into assignments(user_id,title,due_at,${col}) values ($1,'x',now(),$2)`, [a, val]),
      ).rejects.toMatchObject({ code: "42501" });
    }
    await expect(db.query("update assignments set course_id=null where id=$1", [id])).rejects.toMatchObject({
      code: "42501",
    });
    await expect(db.query("update assignments set source_item_id=null where id=$1", [id])).rejects.toMatchObject({
      code: "42501",
    });
    for (const col of ["course_id", "source_item_id"]) {
      await expect(
        db.query(`insert into tests(user_id,title,test_date,${col}) values ($1,'x','2026-12-20',$2)`, [a, courseId]),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(db.query(`update tests set ${col}=null where id=$1`, [t])).rejects.toMatchObject({ code: "42501" });
    }
    const row = (await db.query("select course_id, source_item_id, hidden_at from assignments where id=$1", [id])).rows[0];
    expect(row).toEqual({ course_id: courseId, source_item_id: itemId, hidden_at: null });
  });

  test("one assignment and one test per source item", async () => {
    const { courseId, itemId } = await addClassroomAssignment(a);
    await expect(
      db.query(
        "insert into assignments(user_id,title,due_at,source,course_id,source_item_id) values ($1,'Dup',now(),'classroom',$2,$3)",
        [a, courseId, itemId],
      ),
    ).rejects.toThrow(/unique/);
    const addDetected = () =>
      db.query(
        "insert into tests(user_id,title,test_date,status,source,course_id,source_item_id) values ($1,'T','2026-12-12','candidate','detected',$2,$3)",
        [a, courseId, itemId],
      );
    await addDetected();
    await expect(addDetected()).rejects.toThrow(/unique/);
    // Many rows may have no source item.
    await db.query("insert into tests(user_id,title,test_date) values ($1,'M1','2026-12-20'),($1,'M2','2026-12-21')", [a]);
  });

  test("the service role can upsert on source_item_id with no predicate", async () => {
    const { id, courseId, itemId } = await addClassroomAssignment(a);
    await asService(db);
    const up = await db.query(
      "insert into assignments(user_id,title,due_at,source,course_id,source_item_id) values ($1,'Essay v2','2026-12-11T12:00:00Z','classroom',$2,$3) on conflict (source_item_id) do update set title = excluded.title, due_at = excluded.due_at returning id",
      [a, courseId, itemId],
    );
    expect(up.rows).toEqual([{ id }]);
    expect((await db.query("select title from assignments where source_item_id=$1", [itemId])).rows).toEqual([
      { title: "Essay v2" },
    ]);
    const upsertTest = (title: string) =>
      db.query(
        "insert into tests(user_id,title,test_date,status,source,course_id,source_item_id) values ($1,$2,'2026-12-12','candidate','detected',$3,$4) on conflict (source_item_id) do update set title = excluded.title returning id",
        [a, title, courseId, itemId],
      );
    const first = (await upsertTest("Unit 3")).rows[0].id;
    expect((await upsertTest("Unit 3 test")).rows[0].id).toBe(first);
    expect((await db.query("select title from tests where source_item_id=$1", [itemId])).rows).toEqual([
      { title: "Unit 3 test" },
    ]);
    // Many rows may have no source item.
    await db.query(
      "insert into assignments(user_id,title,due_at) values ($1,'M1',now()),($1,'M2',now())",
      [a],
    );
  });

  test("deleting a course or item keeps the assignment and test, unlinked", async () => {
    const { id, courseId, itemId } = await addClassroomAssignment(a);
    await db.query(
      "insert into tests(user_id,title,test_date,status,source,course_id,source_item_id) values ($1,'T','2026-12-12','candidate','detected',$2,$3)",
      [a, courseId, itemId],
    );
    await db.query("delete from courses where id=$1", [courseId]);
    expect((await db.query("select course_id, source_item_id from assignments where id=$1", [id])).rows[0]).toEqual({
      course_id: null,
      source_item_id: null,
    });
    expect((await db.query("select course_id, source_item_id from tests where user_id=$1", [a])).rows[0]).toEqual({
      course_id: null,
      source_item_id: null,
    });
  });
});

describe("sync lease", () => {
  test("two concurrent batch claims return disjoint users", async () => {
    await addConnection(a);
    await addConnection(b);
    const [c1, c2] = await Promise.all([connectSameDb(db), connectSameDb(db)]);
    extra.push(c1, c2);
    const [r1, r2] = await Promise.all(
      [c1, c2].map((c) => c.query<{ u: string }>("select u from claim_sync_batch(5, $1) u", [NOW])),
    );
    const ids1 = r1.rows.map((r) => r.u);
    const ids2 = r2.rows.map((r) => r.u);
    expect(ids1.filter((x) => ids2.includes(x))).toEqual([]);
    expect([...ids1, ...ids2].sort()).toEqual([a, b].sort());
  });

  test("a claim skips rows another claim holds locked", async () => {
    await addConnection(a);
    await addConnection(b, { lastSyncedAt: at(NOW, -300) });
    const [c1, c2] = await Promise.all([connectSameDb(db), connectSameDb(db)]);
    extra.push(c1, c2);
    await c1.query("begin");
    // Never-synced users go first.
    expect((await c1.query("select u from claim_sync_batch(1, $1) u", [NOW])).rows).toEqual([{ u: a }]);
    expect((await c2.query("select u from claim_sync_batch(5, $1) u", [NOW])).rows).toEqual([{ u: b }]);
    await c1.query("commit");
  });

  test("the lease and the sync interval gate batch claims", async () => {
    await addConnection(a);
    await addConnection(b, { lastSyncedAt: at(NOW, -200) }); // synced 3h20m ago: not due
    await addConnection(await insertUser(db), { status: "needs_reconnect" });
    const claim = async (now: string) =>
      (await db.query<{ u: string }>("select u from claim_sync_batch(5, $1) u", [now])).rows.map((r) => r.u);
    expect(await claim(NOW)).toEqual([a]);
    expect((await db.query("select sync_started_at from google_connections where user_id=$1", [a])).rows[0]).toEqual({
      sync_started_at: new Date(NOW),
    });
    expect(await claim(at(NOW, 9))).toEqual([]);
    // Lease expired after 10 minutes; b is now 3h51m since its last sync.
    expect((await claim(at(NOW, 31))).sort()).toEqual([a, b].sort());
  });

  test("batch claims order by the last attempt, so a failed attempt kept as back-off goes behind", async () => {
    await addConnection(a, { lastSyncedAt: at(NOW, -300), syncStartedAt: at(NOW, -11) });
    await addConnection(b, { lastSyncedAt: at(NOW, -240) });
    expect((await db.query("select u from claim_sync_batch(1, $1) u", [NOW])).rows).toEqual([{ u: b }]);
  });

  test("claim_user_sync claims one user's lease", async () => {
    await addConnection(a, { lastSyncedAt: at(NOW, -5) });
    const claim = async (min: string, now: string) =>
      (await db.query("select claim_user_sync($1, $2::interval, $3) ok", [a, min, now])).rows[0].ok;
    expect(await claim("10 minutes", NOW)).toBe(false); // synced 5 min ago
    expect(await claim("2 minutes", NOW)).toBe(true);
    expect(await claim("2 minutes", at(NOW, 1))).toBe(false); // lease held
    expect(await claim("2 minutes", at(NOW, 11))).toBe(true); // lease expired
    await db.query("update google_connections set status='needs_reconnect' where user_id=$1", [a]);
    expect(await claim("2 minutes", at(NOW, 30))).toBe(false);
    expect((await db.query("select claim_user_sync($1, '1 minute', $2) ok", [b, NOW])).rows[0].ok).toBe(false);
  });
});

const claimItems = async (c: pg.Client, limit: number, user: string | null, now: string, cap = 40) =>
  (await c.query<{ u: string }>("select u from claim_pending_items($1, $2, $3, $4) u", [limit, user, now, cap])).rows.map(
    (r) => r.u,
  );

describe("item parse lease", () => {
  const claim = (c: pg.Client, limit: number, user: string | null, now: string) => claimItems(c, limit, user, now);
  beforeEach(async () => {
    await addConnection(a);
    await addConnection(b);
  });

  test("two concurrent claims return disjoint ids", async () => {
    const course = await addCourse(a);
    const ids = [await addItem(a, course, "1"), await addItem(a, course, "2"), await addItem(a, course, "3")];
    const [c1, c2] = await Promise.all([connectSameDb(db), connectSameDb(db)]);
    extra.push(c1, c2);
    await c1.query("begin");
    const first = await claim(c1, 2, null, NOW);
    const second = await claim(c2, 5, null, NOW);
    await c1.query("commit");
    expect(first).toHaveLength(2);
    expect(second).toHaveLength(1);
    expect(first.filter((x) => second.includes(x))).toEqual([]);
    expect([...first, ...second].sort()).toEqual([...ids].sort());
  });

  test("claims newest first, only pending, and the lease blocks a reclaim for 10 minutes", async () => {
    const course = await addCourse(a);
    const old = await addItem(a, course, "old");
    const recent = await addItem(a, course, "recent");
    const done = await addItem(a, course, "done");
    await db.query("update classroom_items set posted_at = $2 where id = $1", [old, at(NOW, -600)]);
    await db.query("update classroom_items set posted_at = $2 where id = $1", [recent, at(NOW, -5)]);
    await db.query("update classroom_items set parse_status = 'done' where id = $1", [done]);
    expect(await claim(db, 1, null, NOW)).toEqual([recent]);
    expect((await db.query("select parse_started_at from classroom_items where id=$1", [recent])).rows[0]).toEqual({
      parse_started_at: new Date(NOW),
    });
    expect(await claim(db, 5, null, at(NOW, 9))).toEqual([old]);
    expect(await claim(db, 5, null, at(NOW, 9))).toEqual([]);
    expect((await claim(db, 5, null, at(NOW, 11))).sort()).toEqual([recent].sort());
    expect((await claim(db, 5, null, at(NOW, 30))).sort()).toEqual([old, recent].sort());
  });

  test("filters by user when given", async () => {
    const ia = await addItem(a, await addCourse(a));
    const ib = await addItem(b, await addCourse(b));
    expect(await claim(db, 5, b, NOW)).toEqual([ib]);
    expect(await claim(db, 5, null, NOW)).toEqual([ia]);
  });

  test("execute is denied to students and anon", async () => {
    for (const who of [a, null]) {
      await asUser(db, who);
      await expect(db.query("select claim_pending_items(5, null, now(), 40)")).rejects.toMatchObject({ code: "42501" });
      await resetRole(db);
    }
    await asService(db);
    await db.query("select claim_pending_items(5, null, now(), 40)");
  });
});

describe("schema additions", () => {
  test("turned_in_at exists and students cannot read parse_started_at", async () => {
    const itemId = await addItem(a, await addCourse(a));
    await db.query("update classroom_items set turned_in_at = $2 where id = $1", [itemId, NOW]);
    await asUser(db, a);
    await expect(db.query("select turned_in_at from classroom_items")).rejects.toMatchObject({ code: "42501" });
    await expect(db.query("select parse_started_at from classroom_items")).rejects.toMatchObject({ code: "42501" });
  });

  test("background_ai_usage has an index on usage_date", async () => {
    const { rows } = await db.query(
      "select 1 from pg_indexes where tablename = 'background_ai_usage' and indexdef ilike '%(usage_date)%'",
    );
    expect(rows).toHaveLength(1);
  });
});

describe("background AI budget", () => {
  const reserve = async (user: string, opts: { now?: string; cap?: number; budget?: number; estimate?: number } = {}) =>
    (
      await db.query("select reserve_background_parse($1,$2,$3,$4,$5) r", [
        user,
        opts.cap ?? 2,
        opts.budget ?? 1000,
        opts.estimate ?? 100,
        opts.now ?? NOW,
      ])
    ).rows[0].r;
  const record = (user: string, input: number, output: number, cost: number, reserved: number, now = NOW) =>
    db.query("select record_background_ai($1,$2,$3,$4,$5,$6)", [user, input, output, cost, reserved, now]);
  const usage = async (user: string) =>
    (
      await db.query(
        "select usage_date::text d, parses, input_tokens, output_tokens, cost_micro_usd from background_ai_usage where user_id=$1 order by usage_date",
        [user],
      )
    ).rows;
  const totalToday = async () =>
    (await db.query("select coalesce(sum(cost_micro_usd),0)::int n from background_ai_usage where usage_date='2026-12-05'")).rows[0]
      .n;

  test("per-user cap and the reservation estimate", async () => {
    expect([await reserve(a), await reserve(a), await reserve(a)]).toEqual(["ok", "ok", "user_cap"]);
    expect(await usage(a)).toEqual([
      { d: "2026-12-05", parses: 2, input_tokens: "0", output_tokens: "0", cost_micro_usd: "200" },
    ]);
  });

  test("the global budget counts reserved estimates and blocks every user", async () => {
    expect(await reserve(a, { estimate: 400 })).toBe("ok");
    expect(await reserve(b, { estimate: 600 })).toBe("ok"); // total exactly 1000: allowed
    expect(await reserve(b, { estimate: 1 })).toBe("global_cap");
    expect(await reserve(await insertUser(db), { estimate: 1 })).toBe("global_cap");
    // A refused reservation records nothing.
    expect((await usage(b))[0]).toMatchObject({ parses: 1, cost_micro_usd: "600" });
  });

  test("reconciliation lowers or raises the day's total", async () => {
    await reserve(a, { estimate: 500 });
    await reserve(b, { estimate: 500 });
    expect(await reserve(a, { estimate: 1 })).toBe("global_cap");
    await record(a, 100, 10, 200, 500); // cheaper than reserved: frees 300
    expect(await totalToday()).toBe(700);
    expect(await reserve(a, { estimate: 300 })).toBe("ok");
    expect(await totalToday()).toBe(1000);
    await record(b, 100, 10, 650, 500, "2026-12-05T23:59:00Z"); // dearer than reserved: +150
    expect(await totalToday()).toBe(1150);
    expect(await usage(a)).toEqual([
      { d: "2026-12-05", parses: 2, input_tokens: "100", output_tokens: "10", cost_micro_usd: "500" },
    ]);
  });

  test("the next UTC day starts fresh", async () => {
    expect(await reserve(a, { estimate: 1000 })).toBe("ok");
    expect(await reserve(a, { estimate: 1 })).toBe("global_cap");
    expect(await reserve(a, { estimate: 1, now: "2026-12-05T23:59:59Z" })).toBe("global_cap");
    expect(await reserve(a, { estimate: 1, now: "2026-12-06T00:00:00Z" })).toBe("ok");
    expect((await usage(a)).map((r) => [r.d, r.parses, r.cost_micro_usd])).toEqual([
      ["2026-12-05", 1, "1000"],
      ["2026-12-06", 1, "1"],
    ]);
  });

  test("concurrent reservations never exceed the cap", async () => {
    const clients = await Promise.all(Array.from({ length: 10 }, () => connectSameDb(db)));
    extra.push(...clients);
    const res = await Promise.all(
      clients.map((c) => c.query("select reserve_background_parse($1,3,1000000,1,$2) r", [a, NOW])),
    );
    expect(res.filter((r) => r.rows[0].r === "ok").length).toBe(3);
  });

  test("concurrent reservations never exceed the global budget", async () => {
    const users = await Promise.all(Array.from({ length: 10 }, () => insertUser(db)));
    const clients = await Promise.all(users.map(() => connectSameDb(db)));
    extra.push(...clients);
    const E = 250;
    const res = await Promise.all(
      clients.map((c, i) => c.query("select reserve_background_parse($1,5,$2,$3,$4) r", [users[i], 3 * E, E, NOW])),
    );
    expect(res.filter((r) => r.rows[0].r === "ok").length).toBe(3);
    expect(res.filter((r) => r.rows[0].r === "global_cap").length).toBe(7);
    expect(await totalToday()).toBe(3 * E);
  });

  test("reserve_background_parse rejects a negative estimate", async () => {
    await expect(reserve(a, { estimate: -1 })).rejects.toThrow();
    expect(await usage(a)).toEqual([]);
  });

  test("record_background_ai adds tokens to ai_usage but not messages", async () => {
    await db.query("select record_ai_message($1,10,20,$2)", [a, NOW]);
    await record(a, 5, 7, 3, 0);
    expect((await db.query("select messages, input_tokens, output_tokens from ai_usage where user_id=$1", [a])).rows).toEqual([
      { messages: 1, input_tokens: "15", output_tokens: "27" },
    ]);
    await record(b, 5, 7, 3, 0);
    expect((await db.query("select messages, input_tokens, output_tokens from ai_usage where user_id=$1", [b])).rows).toEqual([
      { messages: 0, input_tokens: "5", output_tokens: "7" },
    ]);
    expect((await db.query("select parses, cost_micro_usd from background_ai_usage where user_id=$1", [b])).rows).toEqual([
      { parses: 0, cost_micro_usd: "3" },
    ]);
  });

  test("record_background_ai rejects negative values", async () => {
    await expect(record(a, -1, 0, 0, 0)).rejects.toThrow();
    await expect(record(a, 0, -1, 0, 0)).rejects.toThrow();
    await expect(record(a, 0, 0, -1, 0)).rejects.toThrow();
    await expect(record(a, 0, 0, 0, -1)).rejects.toThrow();
    expect((await db.query("select count(*)::int n from background_ai_usage")).rows[0].n).toBe(0);
    expect((await db.query("select count(*)::int n from ai_usage")).rows[0].n).toBe(0);
  });
});

test("students and anon cannot call the classroom functions or read the budget", async () => {
  await addConnection(a);
  for (const who of [a, null]) {
    await asUser(db, who);
    const calls = [
      () => db.query("select claim_sync_batch(5, now())"),
      () => db.query("select claim_user_sync($1, '1 minute', now())", [a]),
      () => db.query("select reserve_background_parse($1, 2, 1000, 1, now())", [a]),
      () => db.query("select record_background_ai($1, 1, 1, 1, 1, now())", [a]),
      () => db.query("select * from background_ai_usage"),
    ];
    for (const c of calls) await expect(c()).rejects.toMatchObject({ code: "42501" });
  }
  await asService(db);
  expect((await db.query("select claim_user_sync($1, '1 minute', now()) ok", [a])).rows[0].ok).toBe(true);
  expect((await db.query("select reserve_background_parse($1, 2, 1000, 1, now()) r", [a])).rows[0].r).toBe("ok");
  await db.query("select record_background_ai($1, 1, 1, 1, 1, now())", [a]);
  await db.query("select claim_sync_batch(5, now())");
});

describe("parse claims skip users who cannot be parsed", () => {
  test("only users with an active connection have items claimed", async () => {
    const c = await insertUser(db);
    const ia = await addItem(a, await addCourse(a));
    await addItem(b, await addCourse(b));
    await addItem(c, await addCourse(c));
    await addConnection(a);
    await addConnection(b, { status: "needs_reconnect" });
    // c has no connection at all.
    expect(await claimItems(db, 10, null, NOW)).toEqual([ia]);
    expect(await claimItems(db, 10, b, NOW)).toEqual([]);
    expect(await claimItems(db, 10, c, NOW)).toEqual([]);
    const leased = await db.query("select id from classroom_items where parse_started_at is not null");
    expect(leased.rows.map((r) => r.id)).toEqual([ia]);
    expect(await claimItems(db, 10, null, at(NOW, 30))).toEqual([ia]); // b's and c's items are never claimed
  });

  test("a user at today's (UTC) parse cap is skipped; yesterday's usage does not count", async () => {
    const ia = await addItem(a, await addCourse(a));
    const ib = await addItem(b, await addCourse(b));
    await addConnection(a);
    await addConnection(b);
    await db.query("insert into background_ai_usage(user_id, usage_date, parses) values ($1, '2026-12-05', 40)", [a]);
    await db.query("insert into background_ai_usage(user_id, usage_date, parses) values ($1, '2026-12-04', 40)", [b]);
    expect(await claimItems(db, 10, null, NOW, 40)).toEqual([ib]);
    expect(await claimItems(db, 10, a, at(NOW, 30), 41)).toEqual([ia]); // below a higher cap
    // The next UTC day starts fresh.
    await db.query("update classroom_items set parse_started_at = null");
    expect(await claimItems(db, 10, a, "2026-12-06T00:30:00Z", 40)).toEqual([ia]);
  });
});

describe("detected tests follow the claimed content", () => {
  async function seedItem(user = a) {
    const courseId = await addCourse(user);
    const itemId = await addItem(user, courseId); // content_hash 'h'
    return { courseId, itemId };
  }
  const upsert = (user: string, itemId: string, courseId: string, title: string, hash: string) =>
    db.query("select upsert_detected_test($1, $2, $3, 'Bio', $4, '2026-12-11', 0.8, $5)", [user, itemId, courseId, title, hash]);
  const clear = (user: string, itemId: string, hash: string) =>
    db.query("select clear_detected_candidate($1, $2, $3)", [user, itemId, hash]);
  const testsOf = async (itemId: string) =>
    (await db.query("select title, status from tests where source_item_id = $1", [itemId])).rows;

  test("upsert_detected_test with a stale hash is a no-op, for an insert and an update", async () => {
    const { courseId, itemId } = await seedItem();
    await upsert(a, itemId, courseId, "Stale", "old");
    expect(await testsOf(itemId)).toEqual([]);
    await upsert(a, itemId, courseId, "Unit 3 test", "h");
    expect(await testsOf(itemId)).toEqual([{ title: "Unit 3 test", status: "candidate" }]);
    await upsert(a, itemId, courseId, "Stale again", "old");
    expect(await testsOf(itemId)).toEqual([{ title: "Unit 3 test", status: "candidate" }]);
  });

  test("clear_detected_candidate deletes the item's candidate only for the current hash and owner", async () => {
    const { courseId, itemId } = await seedItem();
    await upsert(a, itemId, courseId, "Unit 3 test", "h");
    await clear(a, itemId, "old");
    expect(await testsOf(itemId)).toHaveLength(1);
    await clear(b, itemId, "h");
    expect(await testsOf(itemId)).toHaveLength(1);
    await clear(a, itemId, "h");
    expect(await testsOf(itemId)).toEqual([]);
  });

  test("clear_detected_candidate never touches a confirmed or dismissed test", async () => {
    for (const status of ["confirmed", "dismissed"]) {
      const { courseId, itemId } = await seedItem();
      await upsert(a, itemId, courseId, "Unit 3 test", "h");
      await db.query("update tests set status = $2 where source_item_id = $1", [itemId, status]);
      await clear(a, itemId, "h");
      expect(await testsOf(itemId)).toEqual([{ title: "Unit 3 test", status }]);
    }
  });

  test("students and anon cannot call them", async () => {
    const { courseId, itemId } = await seedItem();
    for (const who of [a, null]) {
      await asUser(db, who);
      await expect(upsert(a, itemId, courseId, "X", "h")).rejects.toMatchObject({ code: "42501" });
      await expect(clear(a, itemId, "h")).rejects.toMatchObject({ code: "42501" });
      await resetRole(db);
    }
    await asService(db);
    await upsert(a, itemId, courseId, "X", "h");
    await clear(a, itemId, "h");
    await resetRole(db);
    expect(await testsOf(itemId)).toEqual([]);
  });
});
