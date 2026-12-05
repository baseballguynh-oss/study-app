import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { supabasePlannerRepo } from "./supabase-repo";
import type { PlannerRepo } from "./types";

/** The planner repo for the current request: everything runs as the signed-in student (RLS applies). */
export async function getPlannerRepo(): Promise<PlannerRepo> {
  return supabasePlannerRepo(await createSupabaseServerClient());
}
