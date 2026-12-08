import { errorLogFields } from "@/lib/log-error";
import { isValidDateString, resolveTimeZone, zonedDateTimeToUtc } from "@/lib/time/local";
import { cleanLine, cleanMaterial, cleanText, contentHash, MATERIALS_MAX, safeClassroomLink } from "./text";
import { openToken, TokenBoxError } from "./token-box";
import {
  GoogleError,
  type AssignmentUpsert,
  type ClassroomGateway,
  type ClassroomRepo,
  type GItem,
  type GSubmission,
  type ItemUpsert,
} from "./types";

export type SyncDeps = { repo: ClassroomRepo; gateway: ClassroomGateway; tokenKey: Buffer; log: (code: string) => void };
export type SyncResult = "synced" | "needs_reconnect" | "failed" | "skipped";

const COURSE_NAME_MAX = 300;
const COURSE_LABEL_MAX = 80;
const ITEM_TITLE_MAX = 300;
const ITEM_BODY_MAX = 8000;
const ASSIGNMENT_TITLE_MAX = 200;
const ASSIGNMENT_WINDOW_MS = 14 * 86_400_000;
const UNTIMED_DUE = "23:59";
const DONE_STATES = new Set(["TURNED_IN", "RETURNED"]);
/** A revoked or insufficient grant from any Google call (FORBIDDEN only reaches here from the account-level list). */
const RECONNECT_CODES = new Set(["INVALID_GRANT", "UNAUTHORIZED", "FORBIDDEN"]);

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/**
 * Google's raw due as a zone-free string for the content hash ("YYYY-MM-DD", plus " HH:MM" when a time is given,
 * "" when there is no due), so a change of the student's time zone does not re-pend the item.
 */
function rawDueKey(due: GItem["due"]): string {
  if (!due) return "";
  const { year, month, day } = due.date;
  const date = `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
  return due.time ? `${date} ${pad(due.time.hours ?? 0)}:${pad(due.time.minutes ?? 0)}` : date;
}

/** Google's due date and time are UTC; a due date without a time means 23:59 in the student's zone. */
function dueAtOf(due: GItem["due"], timeZone: string): string | null {
  if (!due) return null;
  const { year, month, day } = due.date;
  const date = `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
  if (!isValidDateString(date)) return null;
  if (!due.time) return zonedDateTimeToUtc(date, UNTIMED_DUE, timeZone).toISOString();
  const ms = Date.UTC(year, month - 1, day, due.time.hours ?? 0, due.time.minutes ?? 0);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** A Google list that a course-level FORBIDDEN skips (returns []); any other error propagates. */
async function courseList<T>(log: SyncDeps["log"], load: () => Promise<T[]>): Promise<T[]> {
  try {
    return await load();
  } catch (e) {
    if (e instanceof GoogleError && e.code === "FORBIDDEN") {
      log("FORBIDDEN");
      return [];
    }
    throw e;
  }
}

/**
 * Syncs one user's Classroom courses, posts, assignments and turned-in work. The caller has already claimed the
 * sync lease; this never claims. Every failure is recorded with failSync (which keeps the lease as back-off). An
 * unreadable token, or INVALID_GRANT/UNAUTHORIZED from any Google call, or FORBIDDEN from the account-level course
 * list, marks the connection needs_reconnect; a course-level FORBIDDEN only skips that list.
 * Logs carry codes only.
 */
export async function syncUser(deps: SyncDeps, userId: string, timeZone: string, now: Date): Promise<SyncResult> {
  const { repo, gateway, tokenKey, log } = deps;
  const zone = resolveTimeZone(timeZone);
  try {
    const conn = await repo.getConnection(userId);
    if (!conn || conn.status !== "active") return "skipped";

    const accessToken = await gateway.refreshAccessToken(openToken(tokenKey, userId, conn.sealedToken));

    const gCourses = await gateway.listActiveCourses(accessToken);
    const courses = await repo.upsertCourses(
      userId,
      gCourses.map((c) => ({ id: c.id, name: cleanLine(c.name, COURSE_NAME_MAX) || "Untitled course" })),
    );

    // First sync only: also bring in older coursework still due inside the assignment window (a long project posted
    // months ago). Later syncs see it already, so they keep the cheaper stop-at-60-days listing.
    const courseWorkOpts =
      conn.lastSyncedAt === null ? { keepOlderDueFrom: new Date(now.getTime() - ASSIGNMENT_WINDOW_MS) } : undefined;
    const gItems: GItem[] = [];
    const submissions: GSubmission[] = [];
    for (const c of gCourses) {
      gItems.push(...(await courseList(log, () => gateway.listCourseWork(accessToken, c.id, courseWorkOpts))));
      gItems.push(...(await courseList(log, () => gateway.listAnnouncements(accessToken, c.id))));
      submissions.push(...(await courseList(log, () => gateway.listMySubmissions(accessToken, c.id))));
    }

    const courseNames = new Map([...courses.values()].map((c) => [c.id, c.name]));
    const items: ItemUpsert[] = [];
    for (const g of gItems) {
      const course = courses.get(g.courseId);
      if (!course) continue;
      const title = cleanLine(g.title, ITEM_TITLE_MAX);
      const body = cleanText(g.body, ITEM_BODY_MAX);
      const materials = g.materials.slice(0, MATERIALS_MAX).map((m) => cleanMaterial(m.title, m.link));
      const dueAt = g.kind === "coursework" ? dueAtOf(g.due, zone) : null;
      items.push({
        kind: g.kind,
        classroomId: g.id,
        courseId: course.id,
        title,
        body,
        dueAt,
        postedAt: g.postedAt,
        link: safeClassroomLink(g.link),
        materials,
        // Materials join the hash only when there are some, so an item without them keeps its pre-materials hash
        // (no mass re-parse on deploy).
        contentHash: contentHash([
          g.kind,
          title,
          body,
          g.kind === "coursework" ? rawDueKey(g.due) : "",
          ...(materials.length > 0 ? [JSON.stringify(materials)] : []),
        ]),
      });
    }
    const stored = await repo.upsertItems(userId, items);

    const cutoff = now.getTime() - ASSIGNMENT_WINDOW_MS;
    const assignments: AssignmentUpsert[] = [];
    for (const i of items) {
      const row = stored.get(`${i.kind}:${i.classroomId}`);
      if (!row || i.kind !== "coursework" || i.dueAt === null || Date.parse(i.dueAt) < cutoff) continue;
      assignments.push({
        sourceItemId: row.id,
        courseId: i.courseId,
        courseLabel: cleanLine(courseNames.get(i.courseId) ?? "", COURSE_LABEL_MAX) || "Untitled course",
        title: cleanLine(i.title, ASSIGNMENT_TITLE_MAX) || "Untitled assignment",
        dueAt: i.dueAt,
      });
    }
    if (assignments.length > 0) await repo.upsertClassroomAssignments(userId, assignments);

    const turnedIn: { sourceItemId: string; turnedInAt: string }[] = [];
    for (const s of submissions) {
      const row = stored.get(`coursework:${s.courseWorkId}`);
      if (row && DONE_STATES.has(s.state)) turnedIn.push({ sourceItemId: row.id, turnedInAt: s.updatedAt });
    }
    if (turnedIn.length > 0) await repo.markTurnedIn(userId, turnedIn);

    await repo.finishSync(userId, now);
    return "synced";
  } catch (e) {
    if (e instanceof TokenBoxError) return await fail(e.code, true);
    if (e instanceof GoogleError && RECONNECT_CODES.has(e.code)) return await fail(e.code, true);
    return await fail(errorLogFields(e).code ?? "SYNC_FAILED", false);
  }

  async function fail(code: string, needsReconnect: boolean): Promise<"needs_reconnect" | "failed"> {
    log(code);
    try {
      await repo.failSync(userId, code, needsReconnect);
    } catch (e) {
      log(errorLogFields(e).code ?? "FAIL_SYNC_FAILED");
    }
    return needsReconnect ? "needs_reconnect" : "failed";
  }
}
