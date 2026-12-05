"use server";

import { revalidatePath } from "next/cache";
import { formText as text, type FormState } from "@/lib/actions/form-state";
import { guarded } from "@/lib/actions/guarded";
import { requireStudent } from "@/lib/auth/page-access";
import { PLANNER_MESSAGES, type PlannerErrorCode } from "@/lib/planner/inputs";
import { getPlannerRepo } from "@/lib/planner/server";
import * as service from "@/lib/planner/service";
import type { PlannerContext } from "@/lib/planner/service";
import { getStudentTimeZone } from "@/lib/profile/student-time-zone";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const fail = (code: PlannerErrorCode): FormState => ({ error: PLANNER_MESSAGES[code] });

const guard = <T>(name: string, run: () => Promise<T>) => guarded("planner-action", name, run);

async function context(userId: string): Promise<PlannerContext> {
  const timeZone = await getStudentTimeZone(await createSupabaseServerClient(), userId);
  return { timeZone, now: new Date() };
}

function refresh(includeDecks: boolean) {
  revalidatePath("/planner");
  revalidatePath("/dashboard");
  // Deck pages list the student's tests.
  if (includeDecks) revalidatePath("/decks", "layout");
}

type Outcome = { ok: true } | { ok: false; error: PlannerErrorCode };

/** The shared tail of every action: run the service call under the guard, map its error, refresh, report success. */
async function run(name: string, includeDecks: boolean, call: () => Promise<Outcome>): Promise<FormState> {
  const r = await guard(name, call);
  if (!r.ok) return r.state;
  if (!r.value.ok) return fail(r.value.error);
  refresh(includeDecks);
  return { error: null };
}

const rawTest = (f: FormData) => ({
  title: text(f, "title"),
  testDate: text(f, "testDate"),
  courseLabel: text(f, "courseLabel"),
});
const rawAssignment = (f: FormData) => ({
  title: text(f, "title"),
  dueDate: text(f, "dueDate"),
  dueTime: text(f, "dueTime"),
  courseLabel: text(f, "courseLabel"),
});

export async function addTestAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  return run("addTest", true, async () => service.addTest(await getPlannerRepo(), userId, rawTest(formData), await context(userId)));
}

export async function editTestAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  return run("editTest", true, async () =>
    service.editTest(await getPlannerRepo(), userId, text(formData, "testId"), rawTest(formData), await context(userId)),
  );
}

export async function deleteTestAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  return run("deleteTest", true, async () => service.deleteTest(await getPlannerRepo(), userId, text(formData, "testId")));
}

/**
 * Plain Confirm sends only testId, and a blank or missing testDate means "confirm as is". The edit form also sends
 * mode=edit, where a blank date (a cleared or half-typed date input) is INVALID_DATE, never a silent confirm.
 */
export async function confirmTestAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const testDate = text(formData, "testDate").trim();
  if (text(formData, "mode") === "edit" && testDate === "") return fail("INVALID_DATE");
  return run("confirmTest", true, async () =>
    service.confirmTest(
      await getPlannerRepo(),
      userId,
      text(formData, "testId"),
      testDate === "" ? null : testDate,
      await context(userId),
    ),
  );
}

export async function dismissTestAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  return run("dismissTest", true, async () => service.dismissTest(await getPlannerRepo(), userId, text(formData, "testId")));
}

export async function addAssignmentAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  return run("addAssignment", false, async () =>
    service.addAssignment(await getPlannerRepo(), userId, rawAssignment(formData), await context(userId)),
  );
}

export async function editAssignmentAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  return run("editAssignment", false, async () =>
    service.editAssignment(
      await getPlannerRepo(),
      userId,
      text(formData, "assignmentId"),
      rawAssignment(formData),
      await context(userId),
    ),
  );
}

/** `done` must be exactly "true" or "false"; anything else writes nothing. */
export async function toggleAssignmentAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const done = text(formData, "done");
  if (done !== "true" && done !== "false") return fail("NOT_FOUND");
  return run("toggleAssignment", false, async () =>
    service.setAssignmentDone(await getPlannerRepo(), userId, text(formData, "assignmentId"), done === "true", await context(userId)),
  );
}

export async function deleteAssignmentAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  return run("deleteAssignment", false, async () =>
    service.deleteAssignment(await getPlannerRepo(), userId, text(formData, "assignmentId")),
  );
}
