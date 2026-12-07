import { isUuid } from "@/lib/ids";
import type { Assignment, PlannerRepo, PlannerTest } from "./types";

type FakeTest = PlannerTest & { userId: string };
type FakeAssignment = Assignment & { userId: string; hiddenAt?: string | null };
export type FakePlannerState = { tests: FakeTest[]; assignments: FakeAssignment[] };

function strip<T extends { userId: string }>(row: T): Omit<T, "userId"> {
  const { userId, ...rest } = row;
  void userId;
  return rest;
}
const stripAssignment = ({ hiddenAt, ...rest }: FakeAssignment): Assignment => {
  void hiddenAt;
  return strip(rest as Assignment & { userId: string });
};

/**
 * In-memory PlannerRepo that enforces ownership the way RLS does, including the tests update policy: an update
 * that would leave a row as a candidate reads as not found (the database rejects it with 42501).
 */
export function fakePlannerRepo(seed: Partial<FakePlannerState> = {}): { repo: PlannerRepo; state: FakePlannerState } {
  const state: FakePlannerState = { tests: [...(seed.tests ?? [])], assignments: [...(seed.assignments ?? [])] };
  let seq = 0;
  const nextId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
  const testOf = (userId: string, id: string) =>
    isUuid(id) ? state.tests.find((t) => t.id === id && t.userId === userId) : undefined;
  const assignmentOf = (userId: string, id: string) =>
    isUuid(id) ? state.assignments.find((a) => a.id === id && a.userId === userId) : undefined;
  const pubTest = (t: FakeTest): PlannerTest => ({ ...strip(t) });
  const pubAssignment = (a: FakeAssignment): Assignment => stripAssignment(a);

  const repo: PlannerRepo = {
    async listTests(userId, { fromDate, statuses }) {
      return state.tests
        .filter((t) => t.userId === userId && t.testDate >= fromDate && statuses.includes(t.status))
        .sort((a, b) => a.testDate.localeCompare(b.testDate) || a.id.localeCompare(b.id))
        .map(pubTest);
    },
    async getTest(userId, id) {
      const t = testOf(userId, id);
      return t ? pubTest(t) : null;
    },
    async createTest(userId, input) {
      const t: FakeTest = {
        id: nextId(),
        userId,
        ...input,
        status: "confirmed",
        source: "manual",
        confidence: null,
      };
      state.tests.push(t);
      return pubTest(t);
    },
    async updateTest(userId, id, input) {
      const t = testOf(userId, id);
      if (!t || t.status === "candidate") return null;
      Object.assign(t, input);
      return pubTest(t);
    },
    async setTestStatus(userId, id, status, testDate) {
      const t = testOf(userId, id);
      if (!t) return null;
      t.status = status;
      if (testDate !== undefined) t.testDate = testDate;
      return pubTest(t);
    },
    async deleteTest(userId, id) {
      const t = testOf(userId, id);
      if (!t || t.source !== "manual") return false; // the database only lets a student delete manual rows
      state.tests = state.tests.filter((t) => t.id !== id);
      return true;
    },
    async listAssignments(userId, { dueFrom, includeIncompleteBefore }) {
      return state.assignments
        .filter(
          (a) =>
            a.userId === userId &&
            !a.hiddenAt &&
            (a.dueAt >= dueFrom || (includeIncompleteBefore === true && a.completedAt === null)),
        )
        .sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.id.localeCompare(b.id))
        .map(pubAssignment);
    },
    async createAssignment(userId, input) {
      const a: FakeAssignment = { id: nextId(), userId, ...input, completedAt: null, source: "manual", link: null };
      state.assignments.push(a);
      return pubAssignment(a);
    },
    async updateAssignment(userId, id, input) {
      const a = assignmentOf(userId, id);
      if (!a) return null;
      // Mirrors the assignments_guard_synced trigger: Classroom owns a synced assignment's fields.
      if (a.source === "classroom") throw Object.assign(new Error("synced assignment fields are read-only"), { code: "42501" });
      Object.assign(a, input);
      return pubAssignment(a);
    },
    async setAssignmentCompleted(userId, id, completedAt) {
      const a = assignmentOf(userId, id);
      if (!a) return null;
      a.completedAt = completedAt;
      return pubAssignment(a);
    },
    async getAssignment(userId, id) {
      const a = assignmentOf(userId, id);
      return a ? pubAssignment(a) : null;
    },
    async hideAssignment(userId, id) {
      const a = assignmentOf(userId, id);
      if (!a) return false;
      a.hiddenAt = new Date().toISOString();
      return true;
    },
    async deleteAssignment(userId, id) {
      const a = assignmentOf(userId, id);
      if (!a || a.source !== "manual") return false; // the database only lets a student delete manual rows
      state.assignments = state.assignments.filter((a) => a.id !== id);
      return true;
    },
  };
  return { repo, state };
}
