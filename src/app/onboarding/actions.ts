"use server";

import { redirect } from "next/navigation";
import { classroomConfig } from "@/lib/classroom/config";
import { validateOnboarding } from "@/lib/profile/onboarding";
import { completeOnboarding } from "@/lib/profile/save-onboarding";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getCurrentUserId } from "@/lib/supabase/server";

export type OnboardingState = { error: string | null };

const MESSAGES = {
  AGE_REQUIRED: "You must be 13 or older to use Study App.",
  INVALID_TIMEZONE: "Please choose a valid time zone.",
  INVALID_NAME: "Display name must be 60 characters or fewer and contain no control characters.",
} as const;

export async function saveOnboarding(_prev: OnboardingState, formData: FormData): Promise<OnboardingState> {
  // The user id comes from the verified session, never from form data.
  const userId = await getCurrentUserId();
  if (!userId) redirect("/login");

  const result = validateOnboarding({
    ageConfirmed: formData.get("ageConfirmed") === "on",
    timezone: String(formData.get("timezone") ?? ""),
    displayName: String(formData.get("displayName") ?? ""),
  });
  if (!result.ok) return { error: MESSAGES[result.error] };

  // Service role write, only while not yet onboarded (keeps the original age_confirmed_at on a re-run).
  const saved = await completeOnboarding(createSupabaseAdminClient(), userId, result.value, new Date());
  if (saved === "error") return { error: "Could not save your profile. Please try again." };

  // "saved" and "already_onboarded" both continue to the optional Classroom step (it links on to the dashboard),
  // unless Classroom isn't set up for this app: then there is no step to take.
  redirect(classroomConfig() ? "/settings/classroom?welcome=1" : "/dashboard");
}
