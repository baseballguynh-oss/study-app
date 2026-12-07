import type { SupabaseClient } from "@supabase/supabase-js";
import { isUuid } from "@/lib/ids";
import { check, isRlsDenied, iso } from "@/lib/supabase/errors";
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
  classroom_items: { link: string | null } | null;
};

const TEST_COLUMNS = "id, title, test_date, course_label, status, source, confidence";
const ASSIGNMENT_COLUMNS = "id, title, due_at, course_label, completed_at, source, classroom_items(link)";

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
  link: r.classroom_items?.link ?? null,
});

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
    if (isRlsDenied(error)) return null;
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
    return data ? assignmentFromDb(data as unknown as AssignmentRow) : null;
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
      const base = userClient.from("assignments").select(ASSIGNMENT_COLUMNS).eq("user_id", userId).is("hidden_at", null);
      const { data, error } = await (includeIncompleteBefore
        ? base.or(`due_at.gte."${from}",completed_at.is.null`)
        : base.gte("due_at", from))
        .order("due_at", { ascending: true })
        .order("id", { ascending: true });
      check(error, "listAssignments");
      return ((data ?? []) as unknown as AssignmentRow[]).map(assignmentFromDb);
    },
    async createAssignment(userId, input: AssignmentInput) {
      const { data, error } = await userClient
        .from("assignments")
        .insert({ user_id: userId, title: input.title, due_at: input.dueAt, course_label: input.courseLabel })
        .select(ASSIGNMENT_COLUMNS)
        .single();
      check(error, "createAssignment");
      return assignmentFromDb(data as unknown as AssignmentRow);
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
    async getAssignment(userId, id) {
      if (!isUuid(id)) return null;
      const { data, error } = await userClient
        .from("assignments")
        .select(ASSIGNMENT_COLUMNS)
        .eq("id", id)
        .eq("user_id", userId)
        .maybeSingle();
      check(error, "getAssignment");
      return data ? assignmentFromDb(data as unknown as AssignmentRow) : null;
    },
    async hideAssignment(userId, id) {
      return (await assignmentUpdate(userId, id, { hidden_at: new Date().toISOString() }, "hideAssignment")) !== null;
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
