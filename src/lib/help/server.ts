import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { claudeHelpModel } from "./claude-model";
import { helpConfig } from "./config";
import { supabaseFileStore } from "./file-store";
import { supabaseHelpRepo } from "./supabase-repo";
import type { HelpFileStore, HelpModel, HelpRepo } from "./types";

export type HelpServerDeps = { repo: HelpRepo; model: HelpModel; files: HelpFileStore };

let cached: Promise<HelpServerDeps> | undefined;

/**
 * Production wiring for help replies: the repo and the file store as the service role, and the Claude model. Call only
 * after access and the gate have passed (the route loads this module lazily). Built once per module; a failed build is
 * not cached. The client's timeout and zero retries keep one reply inside the route's 60 s limit.
 */
export function helpServerDeps(): Promise<HelpServerDeps> {
  cached ??= (async () => {
    const config = helpConfig();
    if (!config) throw new Error("help AI is not configured");
    const admin = createSupabaseAdminClient();
    return {
      repo: supabaseHelpRepo(admin),
      model: claudeHelpModel(new Anthropic({ apiKey: config.apiKey, timeout: 55_000, maxRetries: 0 }), config.model),
      files: supabaseFileStore(admin),
    };
  })();
  cached.catch(() => {
    cached = undefined;
  });
  return cached;
}

let repoCached: HelpRepo | undefined;

/**
 * Just the repo as the service role: for opening threads and listing history, which never call the AI. Unlike
 * helpServerDeps it needs no ANTHROPIC_API_KEY. Built once per module.
 */
export function helpRepo(): HelpRepo {
  repoCached ??= supabaseHelpRepo(createSupabaseAdminClient());
  return repoCached;
}
