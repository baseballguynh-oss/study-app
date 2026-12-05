import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveTimeZone } from "@/lib/time/local";

/** The student's display name (null when unset) and profile time zone (UTC when unset or invalid), in one query. Throws if it fails. */
export async function getStudentProfile(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ displayName: string | null; timeZone: string }> {
  const { data, error } = await supabase.from("profiles").select("display_name, timezone").eq("id", userId).maybeSingle();
  if (error) throw new Error(`Could not load profile: ${error.message}`);
  return { displayName: data?.display_name ?? null, timeZone: resolveTimeZone(data?.timezone) };
}
