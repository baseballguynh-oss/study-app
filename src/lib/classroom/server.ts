import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { env } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { classroomConfig, parserConfig } from "./config";
import { claudeTestDetector } from "./detector";
import { googleClassroomGateway } from "./google-gateway";
import { googleRedirectUri } from "./oauth";
import { supabaseClassroomRepo } from "./supabase-repo";
import type { ClassroomGateway, ClassroomRepo, TestDetector } from "./types";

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

/** The Claude test detector, or null when ANTHROPIC_API_KEY is not set. Timeout and retries keep one call inside a job's deadline. */
export function getTestDetector(): TestDetector | null {
  const config = parserConfig();
  if (!config) return null;
  return claudeTestDetector(new Anthropic({ apiKey: config.apiKey, timeout: 20_000, maxRetries: 1 }), config.model);
}
