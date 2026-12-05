import { expect, test } from "vitest";
import { fakePlannerRepo } from "./test-fakes";
import * as svc from "./service";

const ME = "00000000-0000-4000-8000-0000000000a1";
const OTHER = "00000000-0000-4000-8000-0000000000b2";
const LA = { timeZone: "America/Los_Angeles", now: new Date("2026-12-04T07:30:00Z") }; // still Dec 3 in LA
const raw = { title: "Bio unit 3", testDate: "2026-12-03", courseLabel: "" };
const asg = { title: "Essay", dueDate: "2026-12-10", dueTime: "", courseLabel: "Bio" };

const candidate = (over = {}) => ({
  id: "00000000-0000-4000-8000-0000000000c1",
  userId: ME,
  title: "Detected quiz",
  testDate: "2026-12-08",
  courseLabel: null,
  status: "candidate" as const,
  source: "detected" as const,
  confidence: 0.8,
  ...over,
});

test("addTest uses the student's local today: Dec 3 in Los Angeles is still today", async () => {
  const { repo, state } = fakePlannerRepo();
  const r = await svc.addTest(repo, ME, raw, LA);
  expect(r).toMatchObject({ ok: true, value: { title: "Bio unit 3", testDate: "2026-12-03", status: "confirmed" } });
  expect(state.tests).toHaveLength(1);
});

test("an invalid time zone falls back to UTC instead of crashing", async () => {
  const { repo, state } = fakePlannerRepo();
  const r = await svc.addTest(repo, ME, raw, { ...LA, timeZone: "Not/AZone" });
  expect(r).toEqual({ ok: false, error: "DATE_IN_PAST" });
  expect(state.tests).toHaveLength(0);
  const a = await svc.addAssignment(repo, ME, asg, { ...LA, timeZone: "" });
  expect(a).toMatchObject({ ok: true, value: { dueAt: "2026-12-10T23:59:00.000Z" } });
});

test("validation errors come back without touching the repo", async () => {
  const { repo, state } = fakePlannerRepo();
  expect(await svc.addTest(repo, ME, { ...raw, title: " " }, LA)).toEqual({ ok: false, error: "TITLE_REQUIRED" });
  expect(await svc.addAssignment(repo, ME, { ...asg, dueTime: "24:00" }, LA)).toEqual({ ok: false, error: "INVALID_TIME" });
  expect(state.tests).toHaveLength(0);
  expect(state.assignments).toHaveLength(0);
});

test("editTest validates and updates", async () => {
  const { repo } = fakePlannerRepo();
  const t = await svc.addTest(repo, ME, raw, LA);
  if (!t.ok) throw new Error("setup");
  const e = await svc.editTest(repo, ME, t.value.id, { ...raw, title: "Chem", testDate: "2026-12-05" }, LA);
  expect(e).toMatchObject({ ok: true, value: { title: "Chem", testDate: "2026-12-05" } });
  expect(await svc.editTest(repo, ME, t.value.id, { ...raw, testDate: "2026-12-02" }, LA)).toEqual({
    ok: false,
    error: "DATE_IN_PAST",
  });
});

test("confirmTest without a date confirms a candidate", async () => {
  const { repo } = fakePlannerRepo({ tests: [candidate()] });
  const r = await svc.confirmTest(repo, ME, candidate().id, null, LA);
  expect(r).toMatchObject({ ok: true, value: { status: "confirmed", testDate: "2026-12-08" } });
});

test("confirmTest with a new date changes the date and confirms in one step", async () => {
  const { repo } = fakePlannerRepo({ tests: [candidate()] });
  const r = await svc.confirmTest(repo, ME, candidate().id, "2026-12-09", LA);
  expect(r).toMatchObject({ ok: true, value: { status: "confirmed", testDate: "2026-12-09" } });
});

test("confirmTest rejects a bad new date and leaves the candidate alone", async () => {
  const { repo, state } = fakePlannerRepo({ tests: [candidate()] });
  expect(await svc.confirmTest(repo, ME, candidate().id, "2026-12-02", LA)).toEqual({ ok: false, error: "DATE_IN_PAST" });
  expect(await svc.confirmTest(repo, ME, candidate().id, "2028-01-01", LA)).toEqual({ ok: false, error: "DATE_TOO_FAR" });
  expect(await svc.confirmTest(repo, ME, candidate().id, "2026-02-30", LA)).toEqual({ ok: false, error: "INVALID_DATE" });
  expect(state.tests[0]).toMatchObject({ status: "candidate", testDate: "2026-12-08" });
});

test("dismissTest dismisses", async () => {
  const { repo } = fakePlannerRepo({ tests: [candidate()] });
  expect(await svc.dismissTest(repo, ME, candidate().id)).toMatchObject({ ok: true, value: { status: "dismissed" } });
});

test("removeTest deletes a manual test", async () => {
  const { repo, state } = fakePlannerRepo();
  const t = await svc.addTest(repo, ME, raw, LA);
  if (!t.ok) throw new Error("setup");
  expect(await svc.removeTest(repo, ME, t.value.id)).toEqual({ ok: true, value: "deleted" });
  expect(state.tests).toHaveLength(0);
});

test("removeTest dismisses a detected confirmed test instead of deleting it", async () => {
  const { repo, state } = fakePlannerRepo({ tests: [candidate({ status: "confirmed" })] });
  expect(await svc.removeTest(repo, ME, candidate().id)).toEqual({ ok: true, value: "dismissed" });
  expect(state.tests).toHaveLength(1);
  expect(state.tests[0].status).toBe("dismissed");
});

test("every test operation on another student's id is NOT_FOUND and changes nothing", async () => {
  const { repo, state } = fakePlannerRepo({ tests: [candidate({ userId: OTHER })] });
  const id = candidate().id;
  const nf = { ok: false, error: "NOT_FOUND" };
  expect(await svc.editTest(repo, ME, id, raw, LA)).toEqual(nf);
  expect(await svc.confirmTest(repo, ME, id, null, LA)).toEqual(nf);
  expect(await svc.confirmTest(repo, ME, id, "2026-12-09", LA)).toEqual(nf);
  expect(await svc.dismissTest(repo, ME, id)).toEqual(nf);
  expect(await svc.removeTest(repo, ME, id)).toEqual(nf);
  expect(state.tests[0]).toMatchObject({ status: "candidate", testDate: "2026-12-08" });
});

test("editing a candidate directly is NOT_FOUND (RLS: an update must not leave a candidate)", async () => {
  const { repo } = fakePlannerRepo({ tests: [candidate()] });
  expect(await svc.editTest(repo, ME, candidate().id, { ...raw, testDate: "2026-12-09" }, LA)).toEqual({
    ok: false,
    error: "NOT_FOUND",
  });
});

test("every assignment operation on another student's id is NOT_FOUND", async () => {
  const { repo, state } = fakePlannerRepo();
  const mine = await svc.addAssignment(repo, OTHER, asg, LA);
  if (!mine.ok) throw new Error("setup");
  const id = mine.value.id;
  const nf = { ok: false, error: "NOT_FOUND" };
  expect(await svc.editAssignment(repo, ME, id, asg, LA)).toEqual(nf);
  expect(await svc.setAssignmentDone(repo, ME, id, true, LA)).toEqual(nf);
  expect(await svc.removeAssignment(repo, ME, id)).toEqual(nf);
  expect(state.assignments).toHaveLength(1);
  expect(state.assignments[0].completedAt).toBeNull();
});

test("setAssignmentDone sets completedAt to now, and false clears it", async () => {
  const { repo } = fakePlannerRepo();
  const a = await svc.addAssignment(repo, ME, asg, LA);
  if (!a.ok) throw new Error("setup");
  const done = await svc.setAssignmentDone(repo, ME, a.value.id, true, LA);
  expect(done).toMatchObject({ ok: true, value: { completedAt: "2026-12-04T07:30:00.000Z" } });
  const undone = await svc.setAssignmentDone(repo, ME, a.value.id, false, LA);
  expect(undone).toMatchObject({ ok: true, value: { completedAt: null } });
});

test("editAssignment validates and updates; removeAssignment deletes a manual one", async () => {
  const { repo, state } = fakePlannerRepo();
  const a = await svc.addAssignment(repo, ME, asg, LA);
  if (!a.ok) throw new Error("setup");
  expect(await svc.editAssignment(repo, ME, a.value.id, { ...asg, dueDate: "2026-02-30" }, LA)).toEqual({
    ok: false,
    error: "INVALID_DATE",
  });
  const e = await svc.editAssignment(repo, ME, a.value.id, { ...asg, title: "Essay v2", dueTime: "08:00" }, LA);
  expect(e).toMatchObject({ ok: true, value: { title: "Essay v2", dueAt: "2026-12-10T16:00:00.000Z" } });
  expect(await svc.removeAssignment(repo, ME, a.value.id)).toEqual({ ok: true, value: "deleted" });
  expect(state.assignments).toHaveLength(0);
});

const classroomAssignment = (over = {}) => ({
  id: "00000000-0000-4000-8000-0000000000d1",
  userId: ME,
  title: "Synced essay",
  dueAt: "2026-12-10T23:59:00.000Z",
  courseLabel: "Bio",
  completedAt: null,
  source: "classroom" as const,
  link: "https://classroom.google.com/c/1/a/2",
  ...over,
});
const LIST = { dueFrom: "2026-11-04T07:30:00.000Z" };

test("removeAssignment hides a classroom assignment: it stays stored but no longer lists", async () => {
  const { repo, state } = fakePlannerRepo({ assignments: [classroomAssignment()] });
  expect(await svc.removeAssignment(repo, ME, classroomAssignment().id)).toEqual({ ok: true, value: "hidden" });
  expect(state.assignments).toHaveLength(1);
  expect(await repo.listAssignments(ME, LIST)).toEqual([]);
});

test("removeAssignment on a foreign classroom assignment is NOT_FOUND and hides nothing", async () => {
  const { repo, state } = fakePlannerRepo({ assignments: [classroomAssignment({ userId: OTHER })] });
  expect(await svc.removeAssignment(repo, ME, classroomAssignment().id)).toEqual({ ok: false, error: "NOT_FOUND" });
  expect(await svc.removeAssignment(repo, ME, "nope")).toEqual({ ok: false, error: "NOT_FOUND" });
  expect(await repo.listAssignments(OTHER, LIST)).toHaveLength(1);
  expect(state.assignments).toHaveLength(1);
});

test("editAssignment on a classroom assignment is READ_ONLY and changes nothing", async () => {
  const { repo, state } = fakePlannerRepo({ assignments: [classroomAssignment()] });
  expect(await svc.editAssignment(repo, ME, classroomAssignment().id, { ...asg, title: "Changed" }, LA)).toEqual({
    ok: false,
    error: "READ_ONLY",
  });
  expect(state.assignments[0]).toMatchObject({ title: "Synced essay", dueAt: "2026-12-10T23:59:00.000Z" });
});

test("editAssignment on a classroom assignment is READ_ONLY even with invalid input", async () => {
  const { repo } = fakePlannerRepo({ assignments: [classroomAssignment()] });
  const bad = { ...asg, title: " ", dueDate: "2026-02-30" };
  expect(await svc.editAssignment(repo, ME, classroomAssignment().id, bad, LA)).toEqual({ ok: false, error: "READ_ONLY" });
});

test("editAssignment on a missing or foreign assignment stays NOT_FOUND", async () => {
  const { repo } = fakePlannerRepo({ assignments: [classroomAssignment({ userId: OTHER })] });
  const nf = { ok: false, error: "NOT_FOUND" };
  expect(await svc.editAssignment(repo, ME, classroomAssignment().id, asg, LA)).toEqual(nf);
  expect(await svc.editAssignment(repo, ME, "00000000-0000-4000-8000-0000000000ff", asg, LA)).toEqual(nf);
});

test("the fake refuses to delete a synced assignment, as the database does", async () => {
  const { repo, state } = fakePlannerRepo({ assignments: [classroomAssignment()] });
  expect(await repo.deleteAssignment(ME, classroomAssignment().id)).toBe(false);
  expect(state.assignments).toHaveLength(1);
});
