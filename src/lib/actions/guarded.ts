import "server-only";
import { unstable_rethrow } from "next/navigation";
import { errorLogFields } from "@/lib/log-error";
import { COMMON_MESSAGES } from "@/lib/messages";
import type { FormState } from "./form-state";

/**
 * Runs the repo-backed part of a server action. An unexpected throw becomes a generic form error; the log carries a
 * fixed tag, the action name and the error's code only when it is a short identifier (never a message, card text,
 * titles, dates or user ids). Next.js control flow (redirect, not-found) is rethrown. Keep redirect() itself outside
 * the callback.
 */
export async function guarded<T>(
  scope: string,
  name: string,
  run: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; state: FormState }> {
  try {
    return { ok: true, value: await run() };
  } catch (err) {
    unstable_rethrow(err);
    console.error(`[${scope}]`, name, errorLogFields(err).code ?? "unknown");
    return { ok: false, state: { error: COMMON_MESSAGES.UNEXPECTED } };
  }
}
