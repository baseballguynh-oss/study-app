import { expect, test } from "vitest";
import { fakePlannerRepo } from "./test-fakes";
import type { Assignment } from "./types";

const U = "u1";
const asg = (o: Partial<Assignment> & { id: string; userId?: string; hiddenAt?: string | null }) => ({
  userId: U,
  title: "Essay",
  dueAt: "2026-10-05T20:00:00.000Z", // about 60 days before Dec 4
  courseLabel: null,
  completedAt: null,
  source: "manual" as const,
  link: null,
  ...o,
});
const DUE_FROM = "2026-11-04T07:30:00.000Z";

test("listAssignments by default returns only assignments due on or after dueFrom", async () => {
  const { repo } = fakePlannerRepo({
    assignments: [asg({ id: "old" }), asg({ id: "new", dueAt: "2026-11-10T20:00:00.000Z" })],
  });
  expect((await repo.listAssignments(U, { dueFrom: DUE_FROM })).map((a) => a.id)).toEqual(["new"]);
});

test("includeIncompleteBefore keeps old incomplete assignments and still drops old completed ones", async () => {
  const { repo } = fakePlannerRepo({
    assignments: [
      asg({ id: "old-open" }),
      asg({ id: "old-done", completedAt: "2026-10-05T21:00:00.000Z" }),
      asg({ id: "new-done", dueAt: "2026-11-10T20:00:00.000Z", completedAt: "2026-11-10T21:00:00.000Z" }),
      asg({ id: "other-user", userId: "u2" }),
    ],
  });
  const got = await repo.listAssignments(U, { dueFrom: DUE_FROM, includeIncompleteBefore: true });
  expect(got.map((a) => a.id)).toEqual(["old-open", "new-done"]);
});

test("listAssignments leaves out hidden assignments", async () => {
  const { repo } = fakePlannerRepo({
    assignments: [asg({ id: "shown", dueAt: "2026-11-10T20:00:00.000Z" }), asg({ id: "hidden", dueAt: "2026-11-10T20:00:00.000Z", hiddenAt: "2026-11-11T00:00:00.000Z" })],
  });
  expect((await repo.listAssignments(U, { dueFrom: DUE_FROM, includeIncompleteBefore: true })).map((a) => a.id)).toEqual(["shown"]);
  expect((await repo.listAssignments(U, { dueFrom: DUE_FROM })).map((a) => a.id)).toEqual(["shown"]);
});

const SYNCED = "00000000-0000-4000-8000-0000000000a1";
const MINE = "00000000-0000-4000-8000-0000000000a2";
test("updateAssignment on a classroom assignment throws 42501 like the database guard; manual rows stay editable", async () => {
  const { repo, state } = fakePlannerRepo({
    assignments: [asg({ id: SYNCED, source: "classroom" }), asg({ id: MINE })],
  });
  const input = { title: "New", dueAt: "2026-11-10T20:00:00.000Z", courseLabel: null };
  await expect(repo.updateAssignment(U, SYNCED, input)).rejects.toMatchObject({ code: "42501" });
  expect(state.assignments.find((a) => a.id === SYNCED)?.title).toBe("Essay");
  expect((await repo.updateAssignment(U, MINE, input))?.title).toBe("New");
});
