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
