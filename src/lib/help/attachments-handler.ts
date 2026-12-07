import { randomUUID } from "node:crypto";
import { accessDeniedResponse, type UserAccess } from "@/lib/auth/access";
import { isUuid } from "@/lib/ids";
import { withCode } from "./reply";
import type { HelpFileStore, HelpRepo } from "./types";
import { MAX_FILES_PER_THREAD, MAX_UPLOAD_BYTES, sniffUpload } from "./uploads";

export type AttachmentsRoute = { params: Promise<{ threadId: string }> };

export type AttachmentsDeps = {
  /** Defaults to the signed-in user's access (loaded lazily). */
  getAccess?: () => Promise<UserAccess>;
  /** Repo and file store; called only after access and the thread id pass. */
  help: () => Promise<{ repo: HelpRepo; files: HelpFileStore }>;
  /** Logs a code; never a file name or file bytes. */
  log: (code: string) => void;
};

/** Multipart framing around the one file. */
const OVERHEAD_BYTES = 64 * 1024;

const fail = (code: string, status: number) => Response.json({ code }, { status });

/**
 * The upload route: one `file` field, checked by its bytes, stored under `{userId}/{threadId}/{uuid}`. Not an AI call, so
 * never gated, but access is required. The client's file name is neither stored nor logged.
 */
export function createAttachmentsHandler(deps: AttachmentsDeps): (req: Request, route: AttachmentsRoute) => Promise<Response> {
  return async (req, route) => {
    let access: UserAccess;
    try {
      access = await (deps.getAccess ?? (async () => (await import("@/lib/supabase/server")).getUserAccess()))();
    } catch (err) {
      deps.log(withCode("UPLOAD_ACCESS_FAILED", err));
      return fail("UPLOAD_UNAVAILABLE", 503);
    }
    if (access.kind !== "ok") return accessDeniedResponse(access);
    const userId = access.userId;

    const { threadId } = await route.params;
    if (!isUuid(threadId)) return fail("BAD_REQUEST", 400);

    const declared = Number(req.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES + OVERHEAD_BYTES) return fail("BAD_FILE", 400);

    let repo: HelpRepo;
    let files: HelpFileStore;
    try {
      ({ repo, files } = await deps.help());
      if (!(await repo.getThread(userId, threadId))) return fail("THREAD_NOT_FOUND", 404);
    } catch (err) {
      deps.log(withCode("UPLOAD_SETUP_FAILED", err));
      return fail("UPLOAD_UNAVAILABLE", 503);
    }

    let file: FormDataEntryValue | null;
    try {
      file = (await req.formData()).get("file");
    } catch {
      return fail("BAD_FILE", 400);
    }
    if (file === null || typeof file === "string" || file.size === 0 || file.size > MAX_UPLOAD_BYTES) return fail("BAD_FILE", 400);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mediaType = sniffUpload(bytes);
    if (!mediaType) return fail("UNSUPPORTED_TYPE", 415);

    let storagePath: string | undefined;
    try {
      if ((await repo.listAttachments(userId, threadId)).length >= MAX_FILES_PER_THREAD) return fail("TOO_MANY_FILES", 409);
      storagePath = `${userId}/${threadId}/${randomUUID()}`;
      await files.put(storagePath, bytes, mediaType);
      const saved = await repo.addAttachment(userId, threadId, { id: randomUUID(), mediaType, storagePath, sizeBytes: bytes.length });
      return Response.json({ id: saved.id, mediaType: saved.mediaType, sizeBytes: saved.sizeBytes }, { status: 201 });
    } catch (err) {
      deps.log(withCode("UPLOAD_FAILED", err));
      if (storagePath) {
        try {
          await files.remove([storagePath]); // no-op when the put itself failed
        } catch (cleanupErr) {
          deps.log(withCode("UPLOAD_CLEANUP_FAILED", cleanupErr));
        }
      }
      return fail("UPLOAD_UNAVAILABLE", 503);
    }
  };
}
