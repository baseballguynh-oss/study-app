"use server";

import { redirect } from "next/navigation";
import { validateOnboarding } from "@/lib/profile/onboarding";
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

  // age_confirmed_at / onboarded_at are not student-writable, so this uses the service role.
  const now = new Date().toISOString();
  const { error } = await createSupabaseAdminClient()
    .from("profiles")
    .update({
      display_name: result.value.displayName,
      timezone: result.value.timezone,
      age_confirmed_at: now,
      onboarded_at: now,
    })
    .eq("id", userId);
  if (error) return { error: "Could not save your profile. Please try again." };

  redirect("/dashboard");
}
