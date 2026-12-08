import type { SupabaseClient } from "@supabase/supabase-js";
import type { HelpFileStore } from "./types";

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
  const e = error as { statusCode?: unknown; status?: unknown } | null;
  const s = e?.statusCode ?? e?.status;
  return s === undefined || s === null ? undefined : String(s);
};

/** HelpFileStore on the private "help-uploads" bucket; `admin` is the service-role client. */
export function supabaseFileStore(admin: SupabaseClient): HelpFileStore {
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
