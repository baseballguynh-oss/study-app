import type { SupabaseClient } from "@supabase/supabase-js";
import { check, iso } from "@/lib/supabase/errors";
import type { ClassroomRepo, Connection, ConnectionStatus, GItem, ItemUpsert, PendingItem, ReserveResult } from "./types";

type ConnectionRow = {
  user_id: string;
  encrypted_refresh_token: string;
  scopes: string[];
  status: Connection["status"];
  last_synced_at: string | null;
};
type ConnectionStatusRow = { status: ConnectionStatus["status"]; last_synced_at: string | null; last_error: string | null };
type PendingRow = {
  id: string;
  user_id: string;
  kind: GItem["kind"];
  title: string;
  body: string;
  due_at: string | null;
  posted_at: string;
  course_id: string;
  content_hash: string;
  parse_attempts: number;
  courses: { name: string } | null;
};

const CONNECTION_COLUMNS = "user_id, encrypted_refresh_token, scopes, status, last_synced_at";
// Never the token: this read feeds the settings page.
const CONNECTION_STATUS_COLUMNS = "status, last_synced_at, last_error";
const PENDING_COLUMNS =
  "id, user_id, kind, title, body, due_at, posted_at, course_id, content_hash, parse_attempts, courses(name)";

/** Keeps the last entry per key (one upsert statement cannot touch the same row twice). */
function lastByKey<T>(rows: T[], key: (r: T) => string): T[] {
  return [...new Map(rows.map((r) => [key(r), r])).values()];
}
const itemKey = (kind: string, classroomId: string) => `${kind}:${classroomId}`;

/**
 * Classroom persistence as the service role (RLS does not apply): every write is scoped to the given user, and the
 * multi-row rules live in service_role-only functions (20261205000002_classroom_repo_rpcs.sql). Every database
 * error throws via check(), which keeps the Postgres code on `.code`.
 */
export function supabaseClassroomRepo(admin: SupabaseClient): ClassroomRepo {
  const rpc = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await admin.rpc(name, args);
    check(error, name);
    return data as T;
  };
  const updateConnection = async (userId: string, patch: Record<string, unknown>, what: string) => {
    const { error } = await admin.from("google_connections").update(patch).eq("user_id", userId);
    check(error, what);
  };

  return {
    async saveConnection(userId, sealedToken, scopes) {
      const { error } = await admin.from("google_connections").upsert(
        // A reconnect also clears the error and the back-off lease, so it can sync immediately.
        {
          user_id: userId,
          encrypted_refresh_token: sealedToken,
          scopes,
          status: "active",
          last_error: null,
          sync_started_at: null,
        },
        { onConflict: "user_id" },
      );
      check(error, "saveConnection");
    },
    async getConnection(userId) {
      const { data, error } = await admin
        .from("google_connections")
        .select(CONNECTION_COLUMNS)
        .eq("user_id", userId)
        .maybeSingle();
      check(error, "getConnection");
      if (!data) return null;
      const r = data as ConnectionRow;
      return {
        userId: r.user_id,
        sealedToken: r.encrypted_refresh_token,
        scopes: r.scopes,
        status: r.status,
        lastSyncedAt: r.last_synced_at ? iso(r.last_synced_at) : null,
      };
    },
    async getConnectionStatus(userId) {
      const { data, error } = await admin
        .from("google_connections")
        .select(CONNECTION_STATUS_COLUMNS)
        .eq("user_id", userId)
        .maybeSingle();
      check(error, "getConnectionStatus");
      if (!data) return null;
      const r = data as ConnectionStatusRow;
      return { status: r.status, lastSyncedAt: r.last_synced_at ? iso(r.last_synced_at) : null, lastError: r.last_error };
    },
    async deleteConnection(userId) {
      const { error } = await admin.from("google_connections").delete().eq("user_id", userId);
      check(error, "deleteConnection");
    },

    async claimSyncBatch(limit, now) {
      return (await rpc<string[] | null>("claim_sync_batch", { p_limit: limit, p_now: now.toISOString() })) ?? [];
    },
    async claimUserSync(userId, minAgeMs, now) {
      if (!Number.isSafeInteger(minAgeMs) || minAgeMs < 0) throw new RangeError("minAgeMs must be a non-negative integer");
      return (
        (await rpc<boolean | null>("claim_user_sync", {
          p_user: userId,
          p_min_age: `${minAgeMs} milliseconds`,
          p_now: now.toISOString(),
        })) === true
      );
    },
    finishSync(userId, now) {
      return updateConnection(
        userId,
        { last_synced_at: now.toISOString(), sync_started_at: null, last_error: null },
        "finishSync",
      );
    },
    failSync(userId, code, needsReconnect) {
      // sync_started_at stays: the lease doubles as back-off.
      return updateConnection(
        userId,
        needsReconnect ? { last_error: code, status: "needs_reconnect" } : { last_error: code },
        "failSync",
      );
    },
    releaseSync(userId) {
      return updateConnection(userId, { sync_started_at: null }, "releaseSync");
    },

    async upsertCourses(userId, courses) {
      const result = new Map<string, { id: string; name: string }>();
      const unique = lastByKey(courses, (c) => c.id);
      if (unique.length > 0) {
        const { data, error } = await admin
          .from("courses")
          .upsert(
            unique.map((c) => ({ user_id: userId, classroom_id: c.id, name: c.name, active: true })),
            { onConflict: "user_id,classroom_id" },
          )
          .select("id, classroom_id, name");
        check(error, "upsertCourses");
        for (const r of (data ?? []) as { id: string; classroom_id: string; name: string }[]) {
          result.set(r.classroom_id, { id: r.id, name: r.name });
        }
      }
      const kept = [...result.values()].map((c) => c.id); // uuids from the database: safe in a filter string
      const base = admin.from("courses").update({ active: false }).eq("user_id", userId).eq("active", true);
      const { error } = await (kept.length > 0 ? base.not("id", "in", `(${kept.join(",")})`) : base);
      check(error, "upsertCourses");
      return result;
    },
    async upsertItems(userId, items) {
      const result = new Map<string, { id: string; changed: boolean }>();
      const unique = lastByKey(items, (i: ItemUpsert) => itemKey(i.kind, i.classroomId));
      if (unique.length === 0) return result;
      const rows = await rpc<{ id: string; kind: string; classroom_id: string; changed: boolean }[] | null>(
        "upsert_classroom_items",
        {
          p_user: userId,
          p_items: unique.map((i) => ({
            kind: i.kind,
            classroom_id: i.classroomId,
            course_id: i.courseId,
            title: i.title,
            body: i.body,
            due_at: i.dueAt,
            posted_at: i.postedAt,
            link: i.link,
            content_hash: i.contentHash,
            materials: i.materials,
          })),
        },
      );
      for (const r of rows ?? []) result.set(itemKey(r.kind, r.classroom_id), { id: r.id, changed: r.changed });
      return result;
    },
    async upsertClassroomAssignments(userId, rows) {
      if (rows.length === 0) return;
      await rpc("upsert_classroom_assignments", {
        p_user: userId,
        p_rows: lastByKey(rows, (r) => r.sourceItemId).map((r) => ({
          source_item_id: r.sourceItemId,
          course_id: r.courseId,
          course_label: r.courseLabel,
          title: r.title,
          due_at: r.dueAt,
        })),
      });
    },
    async markTurnedIn(userId, items) {
      if (items.length === 0) return;
      await rpc("mark_turned_in", {
        p_user: userId,
        p_items: items.map((i) => ({ source_item_id: i.sourceItemId, turned_in_at: i.turnedInAt })),
      });
    },

    async claimPendingItems(limit, opts, now) {
      const ids =
        (await rpc<string[] | null>("claim_pending_items", {
          p_limit: limit,
          p_user: opts.userId ?? null,
          p_now: now.toISOString(),
          p_cap: opts.dailyCap,
        })) ?? [];
      if (ids.length === 0) return [];
      const { data, error } = await admin
        .from("classroom_items")
        .select(PENDING_COLUMNS)
        .in("id", ids)
        .order("posted_at", { ascending: false })
        .order("id", { ascending: true });
      check(error, "claimPendingItems");
      return ((data ?? []) as unknown as PendingRow[]).map(
        (r): PendingItem => ({
          id: r.id,
          userId: r.user_id,
          kind: r.kind,
          title: r.title,
          body: r.body,
          dueAt: r.due_at ? iso(r.due_at) : null,
          postedAt: iso(r.posted_at),
          courseId: r.course_id,
          courseName: r.courses?.name ?? "",
          contentHash: r.content_hash,
          parseAttempts: r.parse_attempts,
        }),
      );
    },
    async finishParse(itemId, status, parsedHash) {
      // Only for the content that was parsed. After a rehash this matches nothing: the sync already reset the item
      // to pending and cleared this parse's lease, and the lease may now belong to a newer worker.
      const { error } = await admin
        .from("classroom_items")
        .update({ parse_status: status, parsed_hash: parsedHash, parse_started_at: null })
        .eq("id", itemId)
        .eq("content_hash", parsedHash);
      check(error, "finishParse");
    },
    async bumpParseAttempt(itemId, contentHash) {
      return (await rpc<number | null>("bump_parse_attempt", { p_item: itemId, p_hash: contentHash })) ?? 0;
    },
    async upsertDetectedTest(userId, t, contentHash) {
      await rpc("upsert_detected_test", {
        p_user: userId,
        p_source_item_id: t.sourceItemId,
        p_course_id: t.courseId,
        p_course_label: t.courseLabel,
        p_title: t.title,
        p_test_date: t.testDate,
        p_confidence: t.confidence,
        p_hash: contentHash,
      });
    },
    async clearDetectedCandidate(userId, sourceItemId, contentHash) {
      await rpc("clear_detected_candidate", { p_user: userId, p_source_item_id: sourceItemId, p_hash: contentHash });
    },

    async reserveParse(userId, cap, budgetMicroUsd, estimateMicroUsd, now) {
      return rpc<ReserveResult>("reserve_background_parse", {
        p_user: userId,
        p_cap: cap,
        p_budget_micro_usd: budgetMicroUsd,
        p_estimate_micro_usd: estimateMicroUsd,
        p_now: now.toISOString(),
      });
    },
    async recordParseUsage(userId, inputTokens, outputTokens, costMicroUsd, reservedMicroUsd, now) {
      await rpc("record_background_ai", {
        p_user: userId,
        p_input: inputTokens,
        p_output: outputTokens,
        p_cost_micro_usd: costMicroUsd,
        p_reserved_micro_usd: reservedMicroUsd,
        p_now: now.toISOString(),
      });
    },
  };
}
