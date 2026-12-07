import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { env } from "@/lib/env";
import { check } from "@/lib/supabase/errors";
import { resolveTimeZone } from "@/lib/time/local";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { classroomConfig, parserConfig } from "./config";
import { claudeTestDetector } from "./detector";
import { googleClassroomGateway } from "./google-gateway";
import { googleRedirectUri } from "./oauth";
import { supabaseClassroomRepo } from "./supabase-repo";
import type { ClassroomGateway, ClassroomRepo, TestDetector } from "./types";

/**
 * The classroom repo as the service role (RLS bypassed): for the OAuth callback, the sync/parse jobs, and the Classroom
 * settings page and actions. Callers on a request path create it only after requireStudent() (or the same access gate)
 * and pass that verified user id; the token-bearing getConnection stays server-side.
 */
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

/** Reads profiles.timezone as the service role; unset or invalid falls back to the default zone. Codes only on failure. */
export function getTimeZoneOf(): (userId: string) => Promise<string> {
  const supabase = createSupabaseAdminClient();
  return async (userId) => {
    const { data, error } = await supabase.from("profiles").select("timezone").eq("id", userId).maybeSingle();
    check(error, "profiles.timezone read");
    return resolveTimeZone(data?.timezone);
  };
}
