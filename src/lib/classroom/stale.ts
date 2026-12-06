import "server-only";
import { errorLogFields } from "@/lib/log-error";
import { classroomConfig } from "./config";
import { getClassroomRepo } from "./server";

/** A connection last synced longer ago than this is synced again when the student opens the app. */
export const CLASSROOM_STALE_MS = 30 * 60_000;

/**
 * Whether the student's Classroom should sync on open: Google is configured, the connection is active, and it never
 * synced or last synced over 30 minutes ago. Call only after requireStudent(), with that verified user id. Reads the
 * token-free status; a failed read is "not stale" (logged by code only), so the page still renders.
 */
export async function classroomStale(userId: string, now: Date): Promise<boolean> {
  if (!classroomConfig()) return false;
  try {
    const conn = await getClassroomRepo().getConnectionStatus(userId);
    if (!conn || conn.status !== "active") return false;
    if (conn.lastSyncedAt === null) return true;
    return now.getTime() - new Date(conn.lastSyncedAt).getTime() > CLASSROOM_STALE_MS;
  } catch (err) {
    const f = errorLogFields(err);
    console.error("[classroom-stale]", f.code ?? f.name);
    return false;
  }
}
