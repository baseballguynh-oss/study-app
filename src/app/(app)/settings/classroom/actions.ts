"use server";

import { revalidatePath } from "next/cache";
import type { FormState } from "@/lib/actions/form-state";
import { guarded } from "@/lib/actions/guarded";
import { requireStudent } from "@/lib/auth/page-access";
import { classroomConfig, parserConfig } from "@/lib/classroom/config";
import { parsePendingItems } from "@/lib/classroom/parse";
import { getClassroomGateway, getClassroomRepo, getTestDetector, getTimeZoneOf } from "@/lib/classroom/server";
import { syncUser } from "@/lib/classroom/sync";
import { openToken } from "@/lib/classroom/token-box";
import type { ClassroomRepo } from "@/lib/classroom/types";
import { errorLogFields } from "@/lib/log-error";

const SCOPE = "[classroom-action]";
/** A student-triggered sync never runs more often than this, whatever the client asks. */
const MIN_SYNC_AGE_MS = 120_000;
/** No new item is parsed after this long, so the action answers promptly. */
const PARSE_DEADLINE_MS = 20_000;
const PARSE_LIMIT = 10;

/** Codes only: never a message, token, user id or student text. */
const logCode = (name: string, code: string) => console.error(SCOPE, name, code);
const codeOf = (err: unknown) => {
  const f = errorLogFields(err);
  return f.code ?? f.name;
};

/** Best-effort revoke of the stored grant; any failure (unreadable token, Google error) only skips it. */
async function revokeGrant(repo: ClassroomRepo, userId: string): Promise<void> {
  try {
    const config = classroomConfig();
    const gateway = getClassroomGateway();
    if (!config || !gateway) return;
    const conn = await repo.getConnection(userId);
    if (!conn) return;
    await gateway.revoke(openToken(config.tokenKey, userId, conn.sealedToken));
  } catch (err) {
    logCode("disconnect", codeOf(err));
  }
}

/** Revokes the Google grant (best-effort) and deletes the connection. Synced courses, assignments and tests stay. */
export async function disconnectClassroomAction(): Promise<FormState> {
  const userId = await requireStudent();
  const r = await guarded("classroom-action", "disconnect", async () => {
    const repo = getClassroomRepo();
    await revokeGrant(repo, userId);
    await repo.deleteConnection(userId);
  });
  if (!r.ok) return r.state;
  revalidatePath("/settings/classroom");
  // Their Classroom prompts (stale check, sync on open) depend on the connection.
  revalidatePath("/dashboard");
  revalidatePath("/planner");
  return { error: null };
}

/** Why a sync did not run or did not finish. Plain codes only, safe to send to the client. */
export type SyncNowResult = { synced: boolean; reason?: "too_soon" | "failed" | "not_configured" };

/**
 * Syncs the student's Classroom now (then parses up to 10 of their pending items) unless it synced within
 * max(2 min, minAgeMs). Never throws to the client except the requireStudent redirect.
 */
export async function syncNowAction(opts: { minAgeMs: number }): Promise<SyncNowResult> {
  const userId = await requireStudent();
  try {
    const config = classroomConfig();
    const gateway = getClassroomGateway();
    if (!config || !gateway) return { synced: false, reason: "not_configured" };

    const requested = opts?.minAgeMs;
    const minAgeMs = Math.max(MIN_SYNC_AGE_MS, Number.isSafeInteger(requested) ? requested : 0);
    const now = new Date();
    const repo = getClassroomRepo();
    if (!(await repo.claimUserSync(userId, minAgeMs, now))) return { synced: false, reason: "too_soon" };

    const log = (code: string) => logCode("syncNow", code);
    const timeZoneOf = getTimeZoneOf();
    const result = await syncUser({ repo, gateway, tokenKey: config.tokenKey, log }, userId, await timeZoneOf(userId), now);

    const parser = parserConfig();
    const detector = getTestDetector();
    if (parser && detector) {
      try {
        await parsePendingItems(
          {
            repo,
            detector,
            model: parser.model,
            budgetMicroUsd: parser.dailyBudgetMicroUsd,
            timeZoneOf,
            log,
            deadline: now.getTime() + PARSE_DEADLINE_MS,
            clock: () => new Date(),
          },
          { limit: PARSE_LIMIT, userId },
        );
      } catch (err) {
        log(codeOf(err)); // the sync itself succeeded; unparsed items stay pending for the job
      }
    }

    revalidatePath("/planner");
    revalidatePath("/dashboard");
    revalidatePath("/settings/classroom");
    return result === "synced" ? { synced: true } : { synced: false, reason: "failed" };
  } catch (err) {
    logCode("syncNow", codeOf(err));
    return { synced: false, reason: "failed" };
  }
}
