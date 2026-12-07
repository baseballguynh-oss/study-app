import { timingSafeEqual } from "node:crypto";
import { parsePendingItems, type ParseDeps, type ParseSummary } from "./parse";
import { syncUser, type SyncDeps, type SyncResult } from "./sync";
import type { ClassroomRepo, TestDetector } from "./types";

/** Users claimed per sync run. */
export const SYNC_BATCH = 5;
/** Items claimed per parse run. */
export const PARSE_BATCH = 20;
/** No new user or item is started after this long; vercel.json maxDuration (60 s) bounds the rest. */
export const JOB_DEADLINE_MS = 25_000;

/** Constant-time compare of the x-cron-secret header with the configured secret; false if either is missing or empty. */
export function checkCronSecret(header: string | null, secret: string | null): boolean {
  if (!header || !secret) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type SyncJobDeps = SyncDeps & {
  repo: ClassroomRepo;
  timeZoneOf: (userId: string) => Promise<string>;
  clock?: () => Date;
  /** Test seam; defaults to syncUser. */
  sync?: (deps: SyncDeps, userId: string, timeZone: string, now: Date) => Promise<SyncResult>;
};

/** Claims due users and syncs them until the deadline; unstarted claims are released. Counts outcomes by status. */
export async function runSyncJob(deps: SyncJobDeps, now: Date): Promise<{ users: number; results: Record<string, number> }> {
  const { repo, timeZoneOf, log, clock = () => new Date(), sync = syncUser } = deps;
  const deadline = now.getTime() + JOB_DEADLINE_MS;
  const claimed = await repo.claimSyncBatch(SYNC_BATCH, now);
  const results: Record<string, number> = {};
  const count = (status: string) => (results[status] = (results[status] ?? 0) + 1);

  for (let i = 0; i < claimed.length; i++) {
    if (clock().getTime() >= deadline) {
      for (const id of claimed.slice(i)) {
        try {
          await repo.releaseSync(id);
          count("released");
        } catch {
          log("RELEASE_FAILED"); // the lease expires on its own
        }
      }
      break;
    }
    const userId = claimed[i];
    try {
      count(await sync({ repo, gateway: deps.gateway, tokenKey: deps.tokenKey, log }, userId, await timeZoneOf(userId), clock()));
    } catch {
      log("SYNC_THREW"); // syncUser normally never throws; the lease stays and expires
      count("failed");
    }
  }
  return { users: claimed.length, results };
}

export type ParseJobDeps = Omit<ParseDeps, "deadline"> & {
  /** Test seam; defaults to parsePendingItems. */
  parse?: (deps: ParseDeps, opts: { limit: number }) => Promise<ParseSummary>;
  detector: TestDetector;
};

export async function runParseJob(deps: ParseJobDeps, now: Date): Promise<ParseSummary> {
  const { parse = parsePendingItems, ...rest } = deps;
  return parse({ ...rest, deadline: now.getTime() + JOB_DEADLINE_MS }, { limit: PARSE_BATCH });
}
