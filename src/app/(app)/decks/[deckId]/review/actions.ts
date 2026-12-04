"use server";

import { requireStudent } from "@/lib/auth/page-access";
import { reviewCard } from "@/lib/study/service";
import { supabaseStudyRepo } from "@/lib/study/supabase-repo";
import type { Grade, ReviewOutcome } from "@/lib/study/types";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const isGrade = (g: unknown): g is Grade => g === 1 || g === 2 || g === 3 || g === 4;

/**
 * Records one review. Client input is untrusted, so it is validated here; anything malformed reads as
 * "not_found". No revalidatePath: re-rendering the review page mid-session would swap the cards prop.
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
  const repo = supabaseStudyRepo(await createSupabaseServerClient(), createSupabaseAdminClient());
  return reviewCard(repo, userId, cardId, expectedReps, grade, new Date());
}
