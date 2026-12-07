import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { claudeHelpModel } from "./claude-model";
import { helpConfig } from "./config";
import { supabaseHelpRepo } from "./supabase-repo";
import type { HelpFileStore, HelpModel, HelpRepo } from "./types";

export type HelpServerDeps = { repo: HelpRepo; model: HelpModel; files: HelpFileStore };

const BUCKET = "help-uploads";

/** Storage failures carry only the status code, never the message (it can echo the path). */
class HelpStorageError extends Error {
  constructor(
    what: string,
    readonly code?: string,
  ) {
    super(`${what} failed`);
    this.name = "HelpStorageError";
  }
}

const statusOf = (error: unknown): string | undefined => {
  const s = (error as { statusCode?: unknown; status?: unknown } | null)?.statusCode ?? (error as { status?: unknown })?.status;
  return s === undefined ? undefined : String(s);
};

/** Interim HelpFileStore on the private bucket; Task 6 replaces it with supabaseFileStore (file-store.ts) and its tests. */
function storageFileStore(admin: SupabaseClient): HelpFileStore {
  const bucket = () => admin.storage.from(BUCKET);
  return {
    async put(path, bytes, mediaType) {
      const { error } = await bucket().upload(path, bytes, { contentType: mediaType, upsert: false });
      if (error) throw new HelpStorageError("put", statusOf(error));
    },
    async get(path) {
      const { data, error } = await bucket().download(path);
      if (error || !data) throw new HelpStorageError("get", statusOf(error));
      return new Uint8Array(await data.arrayBuffer());
    },
    async remove(paths) {
      if (paths.length === 0) return;
      const { error } = await bucket().remove(paths);
      if (error) throw new HelpStorageError("remove", statusOf(error));
    },
  };
}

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
      files: storageFileStore(admin),
    };
  })();
  cached.catch(() => {
    cached = undefined;
  });
  return cached;
}
