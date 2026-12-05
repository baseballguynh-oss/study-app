import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveTimeZone } from "@/lib/time/local";

/** The student's profile time zone, UTC when unset or invalid. Throws if the query fails. */
export async function getStudentTimeZone(supabase: SupabaseClient, userId: string): Promise<string> {
  const { data, error } = await supabase.from("profiles").select("timezone").eq("id", userId).maybeSingle();
  if (error) throw new Error(`Could not load time zone: ${error.message}`);
  return resolveTimeZone(data?.timezone);
}
