import "server-only";
import { env } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { classroomConfig } from "./config";
import { googleClassroomGateway } from "./google-gateway";
import { googleRedirectUri } from "./oauth";
import { supabaseClassroomRepo } from "./supabase-repo";
import type { ClassroomGateway, ClassroomRepo } from "./types";

/** The classroom repo as the service role (RLS bypassed): only for the OAuth callback and the sync/parse jobs. */
export function getClassroomRepo(): ClassroomRepo {
  return supabaseClassroomRepo(createSupabaseAdminClient());
}

/** The Google gateway, or null when the Google env vars are not set. */
export function getClassroomGateway(): ClassroomGateway | null {
  const config = classroomConfig();
  if (!config) return null;
  return googleClassroomGateway({
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    redirectUri: googleRedirectUri(env.APP_URL),
  });
}
