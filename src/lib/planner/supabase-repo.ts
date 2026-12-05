import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/lib/study/ids";
import type { Assignment, AssignmentInput, PlannerRepo, PlannerTest, TestInput, TestStatus } from "./types";

type TestRow = {
  id: string;
  title: string;
  test_date: string;
  course_label: string | null;
  status: TestStatus;
  source: "manual" | "detected";
  confidence: number | null;
};
type AssignmentRow = {
  id: string;
  title: string;
  due_at: string;
  course_label: string | null;
  completed_at: string | null;
  source: "manual" | "classroom";
};

const TEST_COLUMNS = "id, title, test_date, course_label, status, source, confidence";
const ASSIGNMENT_COLUMNS = "id, title, due_at, course_label, completed_at, source";

// Postgres returns timestamptz as "2026-12-04T12:10:00+00:00"; normalize to ISO.
const iso = (s: string) => new Date(s).toISOString();

const testFromDb = (r: TestRow): PlannerTest => ({
  id: r.id,
  title: r.title,
  testDate: r.test_date,
  courseLabel: r.course_label,
  status: r.status,
  source: r.source,
  confidence: r.confidence,
});
const assignmentFromDb = (r: AssignmentRow): Assignment => ({
  id: r.id,
  title: r.title,
  dueAt: iso(r.due_at),
  courseLabel: r.course_label,
  completedAt: r.completed_at ? iso(r.completed_at) : null,
  source: r.source,
});

function check(error: { message: string; code?: string } | null, what: string): void {
  if (error) {
    throw Object.assign(new Error(`${what} failed${error.code ? ` (${error.code})` : ""}: ${error.message}`), {
      code: error.code,
    });
  }
}

/** Postgres insufficient_privilege: what a row-level-security check reports when it rejects a write. */
const RLS_DENIED = "42501";
const isDenied = (error: { code?: string } | null) => error?.code === RLS_DENIED;

/**
 * Planner persistence, run as the student (RLS applies). Every query also filters user_id. Every unexpected
 * database error throws; a non-uuid id reads as not found without querying. An update that RLS rejects (for
 * example editing a detected candidate directly) reads as not found.
 */
export function supabasePlannerRepo(userClient: SupabaseClient): PlannerRepo {
  const testUpdate = async (userId: string, id: string, patch: Record<string, unknown>, what: string) => {
    if (!isUuid(id)) return null;
    const { data, error } = await userClient
      .from("tests")
      .update(patch)
      .eq("id", id)
      .eq("user_id", userId)
      .select(TEST_COLUMNS)
      .maybeSingle();
    if (isDenied(error)) return null;
    check(error, what);
    return data ? testFromDb(data as TestRow) : null;
  };
  const assignmentUpdate = async (userId: string, id: string, patch: Record<string, unknown>, what: string) => {
    if (!isUuid(id)) return null;
    const { data, error } = await userClient
      .from("assignments")
      .update(patch)
      .eq("id", id)
      .eq("user_id", userId)
      .select(ASSIGNMENT_COLUMNS)
      .maybeSingle();
    check(error, what);
    return data ? assignmentFromDb(data as AssignmentRow) : null;
  };

  return {
    async listTests(userId, { fromDate, statuses }) {
      if (statuses.length === 0) return [];
      const { data, error } = await userClient
        .from("tests")
        .select(TEST_COLUMNS)
        .eq("user_id", userId)
        .gte("test_date", fromDate)
        .in("status", statuses)
        .order("test_date", { ascending: true })
        .order("id", { ascending: true });
      check(error, "listTests");
      return ((data ?? []) as TestRow[]).map(testFromDb);
    },
    async getTest(userId, id) {
      if (!isUuid(id)) return null;
      const { data, error } = await userClient
        .from("tests")
        .select(TEST_COLUMNS)
        .eq("id", id)
        .eq("user_id", userId)
        .maybeSingle();
      check(error, "getTest");
      return data ? testFromDb(data as TestRow) : null;
    },
    async createTest(userId, input: TestInput) {
      const { data, error } = await userClient
        .from("tests")
        .insert({ user_id: userId, title: input.title, test_date: input.testDate, course_label: input.courseLabel })
        .select(TEST_COLUMNS)
        .single();
      check(error, "createTest");
      return testFromDb(data as TestRow);
    },
    updateTest(userId, id, input) {
      return testUpdate(
        userId,
        id,
        { title: input.title, test_date: input.testDate, course_label: input.courseLabel },
        "updateTest",
      );
    },
    setTestStatus(userId, id, status, testDate) {
      // One update, so a candidate never sits in the table with a changed date (RLS rejects that).
      return testUpdate(userId, id, testDate === undefined ? { status } : { status, test_date: testDate }, "setTestStatus");
    },
    async deleteTest(userId, id) {
      if (!isUuid(id)) return false;
      const { data, error } = await userClient.from("tests").delete().eq("id", id).eq("user_id", userId).select("id");
      check(error, "deleteTest");
      return (data?.length ?? 0) > 0;
    },
    async listAssignments(userId, { dueFrom, includeIncompleteBefore }) {
      // Normalized (and a non-date throws) before it goes anywhere near a PostgREST filter string.
      const from = iso(dueFrom);
      const base = userClient.from("assignments").select(ASSIGNMENT_COLUMNS).eq("user_id", userId);
      const { data, error } = await (includeIncompleteBefore
        ? base.or(`due_at.gte."${from}",completed_at.is.null`)
        : base.gte("due_at", from))
        .order("due_at", { ascending: true })
        .order("id", { ascending: true });
      check(error, "listAssignments");
      return ((data ?? []) as AssignmentRow[]).map(assignmentFromDb);
    },
    async createAssignment(userId, input: AssignmentInput) {
      const { data, error } = await userClient
        .from("assignments")
        .insert({ user_id: userId, title: input.title, due_at: input.dueAt, course_label: input.courseLabel })
        .select(ASSIGNMENT_COLUMNS)
        .single();
      check(error, "createAssignment");
      return assignmentFromDb(data as AssignmentRow);
    },
    updateAssignment(userId, id, input) {
      return assignmentUpdate(
        userId,
        id,
        { title: input.title, due_at: input.dueAt, course_label: input.courseLabel },
        "updateAssignment",
      );
    },
    setAssignmentCompleted(userId, id, completedAt) {
      return assignmentUpdate(userId, id, { completed_at: completedAt }, "setAssignmentCompleted");
    },
    async deleteAssignment(userId, id) {
      if (!isUuid(id)) return false;
      const { data, error } = await userClient
        .from("assignments")
        .delete()
        .eq("id", id)
        .eq("user_id", userId)
        .select("id");
      check(error, "deleteAssignment");
      return (data?.length ?? 0) > 0;
    },
  };
}
