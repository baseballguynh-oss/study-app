import "server-only";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { supabaseStudyRepo } from "./supabase-repo";
import type { StudyRepo } from "./types";

/**
 * The study repo for the current request. Reads and writes run as the signed-in student; the service-role
 * client is created only inside the record_review call, so no page or action holds it.
 */
export async function getStudyRepo(): Promise<StudyRepo> {
  return supabaseStudyRepo(await createSupabaseServerClient(), (args) =>
    createSupabaseAdminClient().rpc("record_review", args),
  );
}
