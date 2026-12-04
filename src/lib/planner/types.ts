export type TestStatus = "candidate" | "confirmed" | "dismissed";
export type PlannerTest = {
  id: string;
  title: string;
  testDate: string;
  courseLabel: string | null;
  status: TestStatus;
  source: "manual" | "detected";
  confidence: number | null;
};
export type Assignment = {
  id: string;
  title: string;
  dueAt: string;
  courseLabel: string | null;
  completedAt: string | null;
  source: "manual" | "classroom";
};

export type TestInput = { title: string; testDate: string; courseLabel: string | null };
export type AssignmentInput = { title: string; dueAt: string; courseLabel: string | null };

/** Every method is scoped to userId. A missing row, or one that belongs to someone else, reads as null / false. */
export interface PlannerRepo {
  listTests(userId: string, opts: { fromDate: string; statuses: TestStatus[] }): Promise<PlannerTest[]>; // by testDate
  getTest(userId: string, id: string): Promise<PlannerTest | null>;
  createTest(userId: string, input: TestInput): Promise<PlannerTest>;
  updateTest(userId: string, id: string, input: TestInput): Promise<PlannerTest | null>;
  /** With testDate, status and date change in ONE update (RLS rejects any update that leaves a candidate). */
  setTestStatus(
    userId: string,
    id: string,
    status: "confirmed" | "dismissed",
    testDate?: string,
  ): Promise<PlannerTest | null>;
  deleteTest(userId: string, id: string): Promise<boolean>;
  listAssignments(userId: string, opts: { dueFrom: string }): Promise<Assignment[]>; // dueAt >= dueFrom, by dueAt
  createAssignment(userId: string, input: AssignmentInput): Promise<Assignment>;
  updateAssignment(userId: string, id: string, input: AssignmentInput): Promise<Assignment | null>;
  setAssignmentCompleted(userId: string, id: string, completedAt: string | null): Promise<Assignment | null>;
  deleteAssignment(userId: string, id: string): Promise<boolean>;
}
