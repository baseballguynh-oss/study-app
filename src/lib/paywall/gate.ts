import { FAIR_USE_DAILY_MESSAGES, FEATURE_ACCESS, type AiFeature } from "./features";
import type { GateResult, PaywallRepo } from "./types";

function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/** Decides whether a user may use an AI feature right now. Throws if the repo fails: callers must treat that as denied. */
export async function gateAi(
  repo: PaywallRepo,
  req: { userId: string; feature: AiFeature; threadId?: string; now?: Date },
): Promise<GateResult> {
  const { userId, feature, threadId } = req;
  const now = req.now ?? new Date();
  if (FEATURE_ACCESS[feature] === "metered" && !threadId) {
    throw new Error(`gateAi: threadId is required for metered feature "${feature}"`);
  }

  if (await repo.isPremium(userId)) {
    if ((await repo.aiMessagesToday(userId, now)) >= FAIR_USE_DAILY_MESSAGES) {
      return {
        ok: false,
        status: 429,
        body: { code: "FAIR_USE_LIMIT", resetsAt: nextUtcMidnight(now).toISOString() },
      };
    }
    return { ok: true, premium: true, charged: false, remaining: null };
  }

  if (FEATURE_ACCESS[feature] === "premium") {
    return { ok: false, status: 402, body: { code: "UPGRADE_REQUIRED", reason: "PREMIUM_FEATURE" } };
  }

  const use = await repo.consumeHelpUse(userId, threadId as string, now);
  if (!use.allowed) {
    return {
      ok: false,
      status: 402,
      body: { code: "UPGRADE_REQUIRED", reason: "DAILY_LIMIT", resetsAt: use.resetsAt.toISOString() },
    };
  }
  return { ok: true, premium: false, charged: use.charged, remaining: use.remaining };
}
