import type { SupabaseClient } from "@supabase/supabase-js";
import { ThreadNotFoundError, type PaywallRepo } from "./types";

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
      if (error?.code === "P0002") throw new ThreadNotFoundError();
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

    async refundHelpUse(userId, threadId, now) {
      const { data, error } = await admin.rpc("refund_help_use", {
        p_user: userId,
        p_thread: threadId,
        p_now: now.toISOString(),
      });
      if (error) throw new Error(`refund_help_use failed: ${error.message}`);
      if (typeof data !== "boolean") throw new Error("refund_help_use returned unexpected data");
      return data;
    },

    async helpSessionMessages(userId, threadId, now) {
      const { data, error } = await admin.rpc("help_session_messages", {
        p_user: userId,
        p_thread: threadId,
        p_now: now.toISOString(),
      });
      if (error) throw new Error(`help_session_messages failed: ${error.message}`);
      if (typeof data !== "number") throw new Error("help_session_messages returned unexpected data");
      return data;
    },

    async recordAiMessage(userId, inputTokens, outputTokens, now) {
      const { data, error } = await admin.rpc("record_ai_message", {
        p_user: userId,
        p_input_tokens: inputTokens,
        p_output_tokens: outputTokens,
        p_now: now.toISOString(),
      });
      if (error) throw new Error(`record_ai_message failed: ${error.message}`);
      if (typeof data !== "number") throw new Error("record_ai_message returned unexpected data");
      return data;
    },
  };
}
