import "server-only";
import { errorLogFields } from "@/lib/log-error";
import { classroomConfig } from "./config";
import { getClassroomRepo } from "./server";

/** A connection last synced longer ago than this is synced again when the student opens the app. */
export const CLASSROOM_STALE_MS = 30 * 60_000;

/** Booleans only, safe to hand to client components. */
export type ClassroomState = { stale: boolean; needsReconnect: boolean };

const QUIET: ClassroomState = { stale: false, needsReconnect: false };

/**
 * The student's Classroom state from one token-free status read. `stale`: Google is configured, the connection is
 * active, and it never synced or last synced over 30 minutes ago (so it syncs on open). `needsReconnect`: the
 * connection stopped working and the student must reconnect. Call only after requireStudent(), with that verified
 * user id. Not configured, no connection, or a failed read (logged by code only) is both false, so the page still
 * renders.
 */
export async function classroomState(userId: string, now: Date): Promise<ClassroomState> {
  if (!classroomConfig()) return QUIET;
  try {
    const conn = await getClassroomRepo().getConnectionStatus(userId);
    if (!conn) return QUIET;
    if (conn.status !== "active") return { stale: false, needsReconnect: conn.status === "needs_reconnect" };
    const stale = conn.lastSyncedAt === null || now.getTime() - new Date(conn.lastSyncedAt).getTime() > CLASSROOM_STALE_MS;
    return { stale, needsReconnect: false };
  } catch (err) {
    const f = errorLogFields(err);
    console.error("[classroom-stale]", f.code ?? f.name);
    return QUIET;
  }
}

/** Whether the student's Classroom should sync on open; see classroomState. */
export async function classroomStale(userId: string, now: Date): Promise<boolean> {
  return (await classroomState(userId, now)).stale;
}
