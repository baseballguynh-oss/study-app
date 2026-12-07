import { APIError } from "@anthropic-ai/sdk";
import { errorLogFields } from "@/lib/log-error";
import { addDays, isValidDateString, localDateOf, resolveTimeZone } from "@/lib/time/local";
import { DETECTION_SYSTEM_PROMPT, detectionUserContent } from "./detector";
import { costMicroUsd } from "./pricing";
import { cleanLine } from "./text";
import { DetectorError, type ClassroomRepo, type Detection, type DetectorInput, type PendingItem, type TestDetector } from "./types";

/** Background parses per user per UTC day. */
export const BACKGROUND_PARSE_DAILY_CAP = 40;

export type ParseDeps = {
  repo: ClassroomRepo;
  detector: TestDetector;
  model: string;
  budgetMicroUsd: number;
  timeZoneOf: (userId: string) => Promise<string>;
  log: (code: string) => void;
  /** Epoch ms after which no new item is started. */
  deadline: number;
  clock: () => Date;
};
export type ParseSummary = { parsed: number; candidates: number; stoppedBy: "done" | "global_cap" | "deadline" | "api_error" };

const MAX_ATTEMPTS = 3;
const MAX_OUTPUT_TOKENS = 1024;
const ANNOUNCEMENT_MAX_AGE_DAYS = 30;
const TEST_HORIZON_DAYS = 180;
const MIN_CONFIDENCE = 0.5;
const TEST_TITLE_MAX = 120;
const COURSE_LABEL_MAX = 80;

const weekdayOf = (date: string) =>
  new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));

/** The candidate's date, only for a confident test on a real date between today and posted + 180 days; else null. */
function candidateDate(d: Detection, today: string, postedOn: string): string | null {
  if (d.isTest !== true) return null;
  if (!Number.isFinite(d.confidence) || d.confidence < MIN_CONFIDENCE || d.confidence > 1) return null;
  if (typeof d.date !== "string" || !isValidDateString(d.date)) return null;
  if (d.date < today || d.date > addDays(postedOn, TEST_HORIZON_DAYS)) return null;
  return d.date;
}

/**
 * Runs the test detector over claimed pending items within the per-user cap and the global daily budget, and upserts
 * test candidates. Items left unprocessed (user cap, global cap, deadline, API error) stay pending; their lease
 * expires. Only a DetectorError counts against an item's attempts.
 * Logs carry codes only, never item text or model output.
 */
export async function parsePendingItems(deps: ParseDeps, opts: { limit: number; userId?: string }): Promise<ParseSummary> {
  const { repo, detector, model, log, clock } = deps;
  const summary: ParseSummary = { parsed: 0, candidates: 0, stoppedBy: "done" };
  const pastDeadline = () => clock().getTime() >= deps.deadline;
  if (pastDeadline()) return { ...summary, stoppedBy: "deadline" };

  const items = await repo.claimPendingItems(opts.limit, { userId: opts.userId, dailyCap: BACKGROUND_PARSE_DAILY_CAP }, clock());
  const zones = new Map<string, string>();
  const capped = new Set<string>();
  const zoneOf = async (userId: string) => {
    let tz = zones.get(userId);
    if (tz === undefined) zones.set(userId, (tz = resolveTimeZone(await deps.timeZoneOf(userId))));
    return tz;
  };

  for (const item of items) {
    if (pastDeadline()) return { ...summary, stoppedBy: "deadline" };
    if (capped.has(item.userId)) continue;

    const now = clock();
    const tz = await zoneOf(item.userId);
    const today = localDateOf(now, tz);
    const postedOn = localDateOf(new Date(item.postedAt), tz);
    if (isStale(item, now, today, postedOn)) {
      await repo.finishParse(item.id, "skipped", item.contentHash);
      continue;
    }

    const input: DetectorInput = {
      courseName: item.courseName,
      kind: item.kind,
      title: item.title,
      body: item.body,
      postedOn,
      weekday: weekdayOf(postedOn),
    };
    const bytes = Buffer.byteLength(DETECTION_SYSTEM_PROMPT + detectionUserContent(input), "utf8");
    // Bytes >= tokens, so this bounds the real cost from above.
    const estimate = costMicroUsd(model, bytes, MAX_OUTPUT_TOKENS);
    const reserved = await repo.reserveParse(item.userId, BACKGROUND_PARSE_DAILY_CAP, deps.budgetMicroUsd, estimate, now);
    if (reserved === "global_cap") return { ...summary, stoppedBy: "global_cap" };
    if (reserved === "user_cap") {
      capped.add(item.userId);
      continue;
    }

    let result;
    try {
      result = await detector.detect(input);
    } catch (e) {
      // Nothing is recorded: the reservation stays as the charge for this call.
      log(errorCode(e));
      // Anything but a bad answer for this item (auth, credit, rate limit, outage, unknown) is systemic: stop the run
      // and leave the item pending for its lease to expire, rather than burning its attempts.
      if (!(e instanceof DetectorError)) return { ...summary, stoppedBy: "api_error" };
      const attempts = await repo.bumpParseAttempt(item.id, item.contentHash);
      if (attempts >= MAX_ATTEMPTS) await repo.finishParse(item.id, "failed", item.contentHash);
      continue;
    }

    summary.parsed += 1;
    const { inputTokens, outputTokens } = result;
    await repo.recordParseUsage(item.userId, inputTokens, outputTokens, costMicroUsd(model, inputTokens, outputTokens), estimate, now);
    if (result.kind === "refused") {
      await repo.finishParse(item.id, "skipped", item.contentHash);
      continue;
    }

    const testDate = candidateDate(result.detection, today, postedOn);
    if (testDate === null) {
      // This content has no test (any more): drop a candidate an earlier version of the item produced.
      await repo.clearDetectedCandidate(item.userId, item.id, item.contentHash);
    } else {
      const title = typeof result.detection.title === "string" ? result.detection.title : item.title;
      const candidate = {
        sourceItemId: item.id,
        courseId: item.courseId,
        courseLabel: cleanLine(item.courseName, COURSE_LABEL_MAX) || "Untitled course",
        title: cleanLine(title, TEST_TITLE_MAX) || "Test",
        testDate,
        confidence: result.detection.confidence,
      };
      // Only for the content that was parsed: after a rehash this writes nothing.
      await repo.upsertDetectedTest(item.userId, candidate, item.contentHash);
      summary.candidates += 1;
    }
    await repo.finishParse(item.id, "done", item.contentHash);
  }
  return summary;
}

/** A short code for logs: the HTTP status for an API error, else a safe error code or name. Never the message. */
function errorCode(e: unknown): string {
  if (e instanceof APIError && Number.isInteger(e.status)) return `API_${e.status}`;
  const fields = errorLogFields(e);
  return fields.code ?? fields.name;
}

/** Past-due coursework and announcements posted over 30 days before today need no AI. */
function isStale(item: PendingItem, now: Date, today: string, postedOn: string): boolean {
  if (item.kind === "coursework") return item.dueAt !== null && Date.parse(item.dueAt) < now.getTime();
  return postedOn < addDays(today, -ANNOUNCEMENT_MAX_AGE_DAYS);
}
