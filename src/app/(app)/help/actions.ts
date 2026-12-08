"use server";

import { redirect } from "next/navigation";
import { formText as text } from "@/lib/actions/form-state";
import { requireStudent } from "@/lib/auth/page-access";
import { helpRepo } from "@/lib/help/server";
import { isUuid } from "@/lib/ids";

/**
 * Opens (or reopens) the student's help thread for an assignment in "guide" or "answer" mode, then goes to it. Opening is
 * free: no gate and no AI call here. A bad mode, a malformed id or an assignment that is not theirs goes to the dashboard.
 */
export async function openAssignmentHelp(formData: FormData): Promise<void> {
  const userId = await requireStudent();
  const mode = text(formData, "mode");
  const assignmentId = text(formData, "assignmentId");
  if ((mode !== "guide" && mode !== "answer") || !isUuid(assignmentId)) redirect("/dashboard");
  const thread = await helpRepo().openAssignmentThread(userId, assignmentId, mode);
  redirect(thread ? `/help/${thread.id}` : "/dashboard");
}

/** Starts a new general tutor chat and goes to it. Free, like opening an assignment thread. */
export async function startTutorChat(): Promise<void> {
  const userId = await requireStudent();
  const thread = await helpRepo().createTutorThread(userId);
  redirect(`/help/${thread.id}`);
}
