import "server-only";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { supabaseClassroomRepo } from "./supabase-repo";
import type { ClassroomRepo } from "./types";

/** The classroom repo as the service role (RLS bypassed): only for the OAuth callback and the sync/parse jobs. */
export function getClassroomRepo(): ClassroomRepo {
  return supabaseClassroomRepo(createSupabaseAdminClient());
}
