import type { SupabaseClient } from "@supabase/supabase-js";
import type pg from "pg";
import { afterEach, beforeEach, expect, test } from "vitest";
import { asService, asUser, freshDb, insertUser, resetRole } from "../../../test/db/helpers";
import { supabasePlannerRepo } from "./supabase-repo";

// There is no PostgREST here, so the userClient is a recording stub. It does not rename or map anything: it captures
// the table, the patch passed to .update() and the filters exactly as the repo sent them, then replays that patch
// against the real database as the student (RLS applies). That pins the repo's patch keys to the real column names
// and shows how the candidate update policy treats the repo's two update shapes.

let db: pg.Client;
let a: string;
beforeEach(async () => {
  db = await freshDb();
  a = await insertUser(db);
});
afterEach(async () => {
  await db.end();
});

type Capture = {
  table: string;
  patch: Record<string, unknown>;
  filters: [string, unknown][];
  statements: number;
  error: { code?: string } | null;
};

function recordingClient(captures: Capture[]): SupabaseClient {
  return {
    from(table: string) {
      const cap: Capture = { table, patch: {}, filters: [], statements: 0, error: null };
      captures.push(cap);
      const q = {
        update(patch: Record<string, unknown>) {
          cap.patch = patch;
          return q;
        },
        eq(col: string, value: unknown) {
          cap.filters.push([col, value]);
          return q;
        },
        select() {
          return q;
        },
        async maybeSingle() {
          // Replay: update <table> set <patch columns> where <filter columns> returning *, as the student, in ONE statement.
          const ident = /^[a-z_]+$/;
          const cols = Object.keys(cap.patch);
          const where = cap.filters.map(([c]) => c);
          if (![table, ...cols, ...where].every((n) => ident.test(n))) throw new Error("bad identifier");
          const set = cols.map((c, i) => `${c} = $${i + 1}`).join(", ");
          const cond = where.map((c, i) => `${c} = $${cols.length + i + 1}`).join(" and ");
          const values = [...cols.map((c) => cap.patch[c]), ...cap.filters.map(([, v]) => v)];
          await asUser(db, a);
          try {
            cap.statements += 1;
            const { rows } = await db.query(`update ${table} set ${set} where ${cond} returning *`, values);
            return { data: rows[0] ?? null, error: null };
          } catch (e) {
            const err = e as { message: string; code?: string };
            cap.error = { code: err.code };
            return { data: null, error: { message: err.message, code: err.code } };
          } finally {
            await resetRole(db);
          }
        },
      };
      return q;
    },
  } as unknown as SupabaseClient;
}

/** A detected candidate, inserted by the service role (a student cannot create one). */
async function seedCandidate(): Promise<string> {
  await asService(db);
  const { rows } = await db.query<{ id: string }>(
    "insert into tests(user_id,title,test_date,status,source) values ($1,'Bio quiz','2027-01-15','candidate','detected') returning id",
    [a],
  );
  await resetRole(db);
  return rows[0].id;
}

async function stored(id: string) {
  await resetRole(db);
  const { rows } = await db.query(
    "select title, test_date::text as test_date, course_label, status from tests where id = $1",
    [id],
  );
  return rows[0];
}

test("setTestStatus(confirmed, date) is one update with the real column names and confirms a candidate with the new date", async () => {
  const id = await seedCandidate();
  const captures: Capture[] = [];
  const repo = supabasePlannerRepo(recordingClient(captures));

  const result = await repo.setTestStatus(a, id, "confirmed", "2027-01-20");

  expect(captures).toHaveLength(1);
  const [cap] = captures;
  expect(cap.table).toBe("tests");
  expect(Object.keys(cap.patch).sort()).toEqual(["status", "test_date"]);
  expect(cap.patch).toEqual({ status: "confirmed", test_date: "2027-01-20" });
  expect(cap.filters).toEqual([
    ["id", id],
    ["user_id", a],
  ]);
  expect(cap.statements).toBe(1);
  expect(cap.error).toBeNull();
  expect(result?.id).toBe(id);
  expect(result?.status).toBe("confirmed");
  expect(await stored(id)).toMatchObject({ status: "confirmed", test_date: "2027-01-20" });
});

test("updateTest on a candidate is rejected with 42501, which the repo maps to null, and changes nothing", async () => {
  const id = await seedCandidate();
  const captures: Capture[] = [];
  const repo = supabasePlannerRepo(recordingClient(captures));

  const result = await repo.updateTest(a, id, { title: "Edited", testDate: "2027-01-20", courseLabel: "Biology" });

  expect(result).toBeNull();
  expect(captures).toHaveLength(1);
  const [cap] = captures;
  expect(cap.table).toBe("tests");
  expect(Object.keys(cap.patch).sort()).toEqual(["course_label", "test_date", "title"]);
  expect(cap.patch).toEqual({ title: "Edited", test_date: "2027-01-20", course_label: "Biology" });
  expect(cap.filters).toEqual([
    ["id", id],
    ["user_id", a],
  ]);
  expect(cap.error).toEqual({ code: "42501" });
  expect(await stored(id)).toMatchObject({ title: "Bio quiz", test_date: "2027-01-15", status: "candidate" });
});

// hideAssignment runs as the student against the real DB: the recording client replays the patch it captured.
async function seedClassroomAssignment(over: { hidden?: boolean; completed?: boolean } = {}): Promise<string> {
  await asService(db);
  const { rows } = await db.query<{ id: string }>(
    `insert into assignments(user_id,title,due_at,source,hidden_at,completed_at)
     values ($1,'Synced essay','2026-10-01T12:00:00Z','classroom',$2,$3) returning id`,
    [a, over.hidden ? "2026-10-02T00:00:00Z" : null, over.completed ? "2026-10-01T13:00:00Z" : null],
  );
  await resetRole(db);
  return rows[0].id;
}

test("hideAssignment sets only hidden_at on a classroom row as the student, and the row stops listing", async () => {
  const id = await seedClassroomAssignment();
  const captures: Capture[] = [];
  const repo = supabasePlannerRepo(recordingClient(captures));

  expect(await repo.hideAssignment(a, id)).toBe(true);

  expect(captures).toHaveLength(1);
  const [cap] = captures;
  expect(cap.table).toBe("assignments");
  expect(Object.keys(cap.patch)).toEqual(["hidden_at"]);
  expect(typeof cap.patch.hidden_at).toBe("string");
  expect(cap.filters).toEqual([
    ["id", id],
    ["user_id", a],
  ]);
  expect(cap.error).toBeNull();
  await resetRole(db);
  const { rows } = await db.query("select hidden_at, title from assignments where id = $1", [id]);
  expect(rows[0].hidden_at).not.toBeNull();
  expect(rows[0].title).toBe("Synced essay");
});

test("hideAssignment on someone else's row changes nothing and reads false", async () => {
  const id = await seedClassroomAssignment();
  const other = await insertUser(db);
  const repo = supabasePlannerRepo(recordingClient([]));
  expect(await repo.hideAssignment(other, id)).toBe(false);
  await resetRole(db);
  const { rows } = await db.query("select hidden_at from assignments where id = $1", [id]);
  expect(rows[0].hidden_at).toBeNull();
});

/** Translates the recorded PostgREST filter calls mechanically into a SQL where clause (only the shapes the repo uses). */
function filtersToSql(calls: [string, ...unknown[]][]): { where: string; values: unknown[] } {
  const parts: string[] = [];
  const values: unknown[] = [];
  const ident = /^[a-z_]+$/;
  const bind = (v: unknown) => (values.push(v), `$${values.length}`);
  const cond = (col: string, op: string, v: unknown) => {
    if (!ident.test(col)) throw new Error("bad identifier");
    if (op === "eq") return `${col} = ${bind(v)}`;
    if (op === "gte") return `${col} >= ${bind(v)}`;
    if (op === "is" && v === null) return `${col} is null`;
    throw new Error(`unsupported filter ${op}`);
  };
  for (const [m, ...args] of calls) {
    if (m === "eq" || m === "gte" || m === "is") parts.push(cond(args[0] as string, m, args[1]));
    else if (m === "or") {
      // e.g. due_at.gte."2026-11-04T07:30:00.000Z",completed_at.is.null
      const alts = (args[0] as string).split(/,(?=[a-z_]+\.)/).map((t) => {
        const [, col, op, raw] = /^([a-z_]+)\.([a-z]+)\.(.*)$/.exec(t) ?? [];
        return cond(col, op, raw === "null" ? null : raw.replace(/^"|"$/g, ""));
      });
      parts.push(`(${alts.join(" or ")})`);
    } else if (!["from", "select", "order"].includes(m)) throw new Error(`unsupported call ${m}`);
  }
  return { where: parts.join(" and "), values };
}

test("listAssignments' own recorded filters, replayed as SQL as the student, skip a hidden incomplete row and keep the embed", async () => {
  const visible = await seedClassroomAssignment();
  const hidden = await seedClassroomAssignment({ hidden: true }); // incomplete (completed_at null) but hidden
  const calls: [string, ...unknown[]][] = [];
  const recorder = {
    from: (table: string) => {
      calls.push(["from", table]);
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "or", "gte", "order"]) q[m] = (...args: unknown[]) => (calls.push([m, ...args]), q);
      q.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
      return q;
    },
  } as unknown as SupabaseClient;
  await supabasePlannerRepo(recorder).listAssignments(a, {
    dueFrom: "2026-11-04T07:30:00.000Z",
    includeIncompleteBefore: true,
  });
  // The recorded filter list is pinned exactly, so drift in the repo shows up here.
  expect(calls.filter(([m]) => ["eq", "is", "gte", "or"].includes(m))).toEqual([
    ["eq", "user_id", a],
    ["is", "hidden_at", null],
    ["or", 'due_at.gte."2026-11-04T07:30:00.000Z",completed_at.is.null'],
  ]);
  expect(String(calls.find(([m]) => m === "select")?.[1])).toContain("classroom_items(link)");

  // The recorded calls, translated mechanically to SQL and run as the student against the real DB.
  const { where, values } = filtersToSql(calls);
  await asUser(db, a);
  const { rows } = await db.query<{ id: string }>(`select id from assignments where ${where} order by id`, values);
  await resetRole(db);
  expect(rows.map((r) => r.id)).toEqual([visible]);
  expect(rows.map((r) => r.id)).not.toContain(hidden);
});
