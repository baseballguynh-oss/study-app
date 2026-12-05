"use server";

import { guarded } from "@/lib/actions/guarded";
import { requireStudent } from "@/lib/auth/page-access";
import { reviewCard } from "@/lib/study/service";
import { getStudyRepo } from "@/lib/study/server";
import type { Grade, ReviewOutcome } from "@/lib/study/types";

const isGrade = (g: unknown): g is Grade => g === 1 || g === 2 || g === 3 || g === 4;

/**
 * Records one review. Client input is untrusted, so it is validated here; anything malformed reads as
 * "not_found". An unexpected database error is logged by the shared guard (code only) and then thrown as a generic
 * error, so the client keeps the card and offers a retry. No revalidatePath: re-rendering the review page mid-session would swap the cards prop.
 */
export async function gradeCardAction(input: {
  cardId: string;
  expectedReps: number;
  grade: Grade;
}): Promise<ReviewOutcome> {
  const userId = await requireStudent();
  const { cardId, expectedReps, grade } = (input ?? {}) as Partial<typeof input>;
  if (
    typeof cardId !== "string" ||
    !isGrade(grade) ||
    typeof expectedReps !== "number" ||
    !Number.isSafeInteger(expectedReps) ||
    expectedReps < 0
  ) {
    return "not_found";
  }
  const r = await guarded("study-action", "gradeCard", async () =>
    reviewCard(await getStudyRepo(), userId, cardId, expectedReps, grade, new Date()),
  );
  // The guard has already logged the code. Throw a generic error so the client keeps the card and shows its retry toast.
  if (!r.ok) throw new Error("grade failed");
  return r.value;
}
