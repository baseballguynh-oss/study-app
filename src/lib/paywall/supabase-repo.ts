import type { SupabaseClient } from "@supabase/supabase-js";
import type { PaywallRepo } from "./types";

/** Service-role backed repo. Every failure throws: an RPC error must never be read as "allowed". */
export function supabasePaywallRepo(admin: SupabaseClient): PaywallRepo {
  return {
    async isPremium(userId) {
      const { data, error } = await admin.rpc("is_premium", { p_user: userId });
      if (error) throw new Error(`is_premium failed: ${error.message}`);
      if (typeof data !== "boolean") throw new Error("is_premium returned unexpected data");
      return data;
    },

    async consumeHelpUse(userId, threadId, now) {
      const { data, error } = await admin.rpc("consume_help_use", {
        p_user: userId,
        p_thread: threadId,
        p_now: now.toISOString(),
      });
      if (error) throw new Error(`consume_help_use failed: ${error.message}`);
      const row = Array.isArray(data) ? data[0] : null;
      const resetsAt = row ? new Date(row.resets_at) : null;
      if (
        !row ||
        typeof row.allowed !== "boolean" ||
        typeof row.charged !== "boolean" ||
        !(row.remaining === null || typeof row.remaining === "number") ||
        !resetsAt ||
        Number.isNaN(resetsAt.getTime())
      ) {
        throw new Error("consume_help_use returned unexpected data");
      }
      return { allowed: row.allowed, charged: row.charged, remaining: row.remaining, resetsAt };
    },

    async aiMessagesToday(userId, now) {
      const { data, error } = await admin.rpc("ai_messages_today", { p_user: userId, p_now: now.toISOString() });
      if (error) throw new Error(`ai_messages_today failed: ${error.message}`);
      if (typeof data !== "number") throw new Error("ai_messages_today returned unexpected data");
      return data;
    },
  };
}
