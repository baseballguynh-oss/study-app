import type { SupabaseClient } from "@supabase/supabase-js";

export type CompleteOnboardingResult = "saved" | "already_onboarded" | "error";

/**
 * Writes the validated onboarding answers with the service role (age_confirmed_at / onboarded_at are not
 * student-writable). Runs only while onboarded_at is null, so re-submitting the form can never overwrite the
 * original age-confirmation timestamp. The profile row always exists (created by the new-user trigger), so
 * zero updated rows means the student is already onboarded.
 */
export async function completeOnboarding(
  admin: SupabaseClient,
  userId: string,
  value: { displayName: string | null; timezone: string },
  now: Date,
): Promise<CompleteOnboardingResult> {
  const at = now.toISOString();
  const { data, error } = await admin
    .from("profiles")
    .update({ display_name: value.displayName, timezone: value.timezone, age_confirmed_at: at, onboarded_at: at })
    .eq("id", userId)
    .is("onboarded_at", null)
    .select("id");
  if (error) return "error";
  return data && data.length > 0 ? "saved" : "already_onboarded";
}
