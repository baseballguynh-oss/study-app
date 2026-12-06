import { beforeEach, expect, test, vi } from "vitest";

const calls: string[] = [];
const service = {
  addTest: vi.fn(),
  editTest: vi.fn(),
  removeTest: vi.fn(),
  confirmTest: vi.fn(),
  dismissTest: vi.fn(),
  addAssignment: vi.fn(),
  editAssignment: vi.fn(),
  setAssignmentDone: vi.fn(),
  removeAssignment: vi.fn(),
};
const requireStudent = vi.fn(async () => {
  calls.push("requireStudent");
  return "user-secret-id";
});
vi.mock("@/lib/auth/page-access", () => ({ requireStudent: () => requireStudent() }));
vi.mock("@/lib/planner/service", () => ({
  addTest: (...a: unknown[]) => service.addTest(...a),
  editTest: (...a: unknown[]) => service.editTest(...a),
  removeTest: (...a: unknown[]) => service.removeTest(...a),
  confirmTest: (...a: unknown[]) => service.confirmTest(...a),
  dismissTest: (...a: unknown[]) => service.dismissTest(...a),
  addAssignment: (...a: unknown[]) => service.addAssignment(...a),
  editAssignment: (...a: unknown[]) => service.editAssignment(...a),
  setAssignmentDone: (...a: unknown[]) => service.setAssignmentDone(...a),
  removeAssignment: (...a: unknown[]) => service.removeAssignment(...a),
}));
vi.mock("@/lib/planner/server", () => ({
  getPlannerRepo: async () => {
    calls.push("repo");
    return {};
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => {
    calls.push("supabase");
    return {};
  },
}));
vi.mock("@/lib/profile/student-time-zone", () => ({
  getStudentTimeZone: async () => {
    calls.push("timeZone");
    return "America/New_York";
  },
}));
const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

import {
  addAssignmentAction,
  addTestAction,
  confirmTestAction,
  deleteAssignmentAction,
  deleteTestAction,
  dismissTestAction,
  editAssignmentAction,
  editTestAction,
  toggleAssignmentAction,
} from "./actions";

const form = (fields: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const GENERIC = "Something went wrong. Please try again.";
const actions = [
  ["addTestAction", addTestAction, "addTest"],
  ["editTestAction", editTestAction, "editTest"],
  ["deleteTestAction", deleteTestAction, "removeTest"],
  ["confirmTestAction", confirmTestAction, "confirmTest"],
  ["dismissTestAction", dismissTestAction, "dismissTest"],
  ["addAssignmentAction", addAssignmentAction, "addAssignment"],
  ["editAssignmentAction", editAssignmentAction, "editAssignment"],
  ["toggleAssignmentAction", toggleAssignmentAction, "setAssignmentDone"],
  ["deleteAssignmentAction", deleteAssignmentAction, "removeAssignment"],
] as const;
const testActions = new Set(["addTest", "editTest", "removeTest", "confirmTest", "dismissTest"]);

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  calls.length = 0;
  requireStudent.mockClear();
  revalidatePath.mockReset();
  for (const fn of Object.values(service)) fn.mockReset();
  errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
});

test.each(actions)("%s calls requireStudent before touching the repo", async (_n, action, svc) => {
  service[svc].mockResolvedValue({ ok: true, value: {} });
  await action({ error: null }, form({ done: "true" }));
  expect(calls[0]).toBe("requireStudent");
  // Every later dependency (repo, Supabase client, time zone) runs only after the gate.
  for (const c of calls.slice(1)) expect(c).not.toBe("requireStudent");
  expect(calls.indexOf("requireStudent")).toBeLessThan(
    Math.min(...["repo", "supabase", "timeZone"].map((c) => (calls.includes(c) ? calls.indexOf(c) : Infinity))),
  );
});

test.each(actions)("%s makes no service, repo, client or time-zone calls when requireStudent rejects", async (_n, action) => {
  requireStudent.mockImplementationOnce(async () => {
    calls.push("requireStudent");
    throw new Error("NEXT_REDIRECT");
  });
  await expect(action({ error: null }, form({ done: "true" }))).rejects.toThrow("NEXT_REDIRECT");
  expect(calls).toEqual(["requireStudent"]);
  for (const fn of Object.values(service)) expect(fn).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

test.each(actions)("%s ignores a user id from form data", async (_n, action, svc) => {
  service[svc].mockResolvedValue({ ok: true, value: {} });
  await action({ error: null }, form({ userId: "attacker", user_id: "attacker", done: "true" }));
  const args = service[svc].mock.calls[0];
  expect(args[1]).toBe("user-secret-id");
  expect(JSON.stringify(args)).not.toContain("attacker");
});

test.each(actions)("%s returns a generic error and logs only the code when the service throws", async (n, action, svc) => {
  service[svc].mockRejectedValue(Object.assign(new Error("secret title"), { code: "XX000" }));
  const state = await action({ error: null }, form({ title: "Secret title", done: "true" }));
  expect(state).toEqual({ error: GENERIC });
  expect(errorLog.mock.calls).toEqual([["[planner-action]", n.replace("Action", ""), "XX000"]]);
  expect(JSON.stringify(errorLog.mock.calls)).not.toContain("user-secret-id");
});

test.each(actions)("%s revalidates the planner and dashboard (and decks for tests) on success", async (_n, action, svc) => {
  service[svc].mockResolvedValue({ ok: true, value: {} });
  expect(await action({ error: null }, form({ done: "true" }))).toEqual({ error: null });
  const paths = revalidatePath.mock.calls.map((c) => JSON.stringify(c));
  expect(paths).toContain(JSON.stringify(["/planner"]));
  expect(paths).toContain(JSON.stringify(["/dashboard"]));
  expect(paths.includes(JSON.stringify(["/decks", "layout"]))).toBe(testActions.has(svc));
});

test("a service error maps to its message and nothing is revalidated", async () => {
  service.addTest.mockResolvedValue({ ok: false, error: "DATE_IN_PAST" });
  expect(await addTestAction({ error: null }, form())).toEqual({ error: "That date has already passed." });
  expect(revalidatePath).not.toHaveBeenCalled();
});

test("toggle with a done value other than true or false is NOT_FOUND and writes nothing", async () => {
  for (const done of ["yes", "", "TRUE", "1"]) {
    expect(await toggleAssignmentAction({ error: null }, form({ assignmentId: "a1", done }))).toEqual({
      error: "That item no longer exists.",
    });
  }
  expect(await toggleAssignmentAction({ error: null }, form({ assignmentId: "a1" }))).toEqual({
    error: "That item no longer exists.",
  });
  expect(service.setAssignmentDone).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

test("toggle passes done as a boolean", async () => {
  service.setAssignmentDone.mockResolvedValue({ ok: true, value: {} });
  await toggleAssignmentAction({ error: null }, form({ assignmentId: "a1", done: "true" }));
  await toggleAssignmentAction({ error: null }, form({ assignmentId: "a1", done: "false" }));
  expect(service.setAssignmentDone.mock.calls.map((c) => c[3])).toEqual([true, false]);
});

test("confirm treats a blank or missing date as confirm as is, and passes a given date through", async () => {
  service.confirmTest.mockResolvedValue({ ok: true, value: {} });
  await confirmTestAction({ error: null }, form({ testId: "t1" }));
  await confirmTestAction({ error: null }, form({ testId: "t1", testDate: "  " }));
  await confirmTestAction({ error: null }, form({ testId: "t1", testDate: "2026-12-10" }));
  expect(service.confirmTest.mock.calls.map((c) => c[3])).toEqual([null, null, "2026-12-10"]);
});

test("confirm in edit mode with a blank or missing date is INVALID_DATE and makes no service call", async () => {
  const variants: Record<string, string>[] = [
    { testId: "t1", mode: "edit", testDate: "" },
    { testId: "t1", mode: "edit", testDate: "   " },
    { testId: "t1", mode: "edit" },
  ];
  for (const fields of variants) {
    expect(await confirmTestAction({ error: null }, form(fields))).toEqual({ error: "Pick a real date." });
  }
  expect(calls[0]).toBe("requireStudent");
  expect(calls).not.toContain("repo");
  expect(service.confirmTest).not.toHaveBeenCalled();
  expect(revalidatePath).not.toHaveBeenCalled();
});

test("confirm in edit mode passes a given date through", async () => {
  service.confirmTest.mockResolvedValue({ ok: true, value: {} });
  await confirmTestAction({ error: null }, form({ testId: "t1", mode: "edit", testDate: "2026-12-10" }));
  expect(service.confirmTest.mock.calls[0][3]).toBe("2026-12-10");
});

test("the service gets the student's zone and the request time", async () => {
  service.addAssignment.mockResolvedValue({ ok: true, value: {} });
  await addAssignmentAction({ error: null }, form({ title: "Essay", dueDate: "2026-12-10", dueTime: "", courseLabel: "" }));
  const [, , raw, ctx] = service.addAssignment.mock.calls[0];
  expect(raw).toEqual({ title: "Essay", dueDate: "2026-12-10", dueTime: "", courseLabel: "" });
  expect(ctx.timeZone).toBe("America/New_York");
  expect(ctx.now).toBeInstanceOf(Date);
});

test("Hide on a Classroom assignment goes through deleteAssignmentAction to removeAssignment with the assignment id", async () => {
  service.removeAssignment.mockResolvedValue({ ok: true, value: "hidden" });
  expect(await deleteAssignmentAction({ error: null }, form({ assignmentId: "a9" }))).toEqual({ error: null });
  expect(service.removeAssignment).toHaveBeenCalledTimes(1);
  const [, userId, id] = service.removeAssignment.mock.calls[0];
  expect(userId).toBe("user-secret-id");
  expect(id).toBe("a9");
  expect(revalidatePath).toHaveBeenCalledWith("/planner");
});

test("Dismiss on a detected test goes through deleteTestAction to removeTest with the test id", async () => {
  service.removeTest.mockResolvedValue({ ok: true, value: "dismissed" });
  expect(await deleteTestAction({ error: null }, form({ testId: "t7" }))).toEqual({ error: null });
  const [, userId, id] = service.removeTest.mock.calls[0];
  expect(userId).toBe("user-secret-id");
  expect(id).toBe("t7");
});
