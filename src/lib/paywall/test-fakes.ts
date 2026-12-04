import type { PaywallRepo } from "./types";

export type FakeRepoOptions = {
  /** Premium entitlement. Default false. */
  premium?: boolean;
  /** Free help uses left today. Default 3. */
  usesLeft?: number;
  /** AI messages already sent today (fair-use counter). Default 0. */
  messagesToday?: number;
  /** resetsAt returned by consumeHelpUse. Default: next UTC midnight after `now`. */
  resetsAt?: Date;
};

export type FakeRepo = PaywallRepo & {
  calls: { isPremium: number; consumeHelpUse: number; aiMessagesToday: number };
  /** Arguments of every consumeHelpUse call, in order. */
  consumed: { userId: string; threadId: string }[];
};

function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/** In-memory PaywallRepo that records calls. Mirrors consume_help_use: premium is never charged, free users burn one use per new thread (repeat calls on a charged thread are free). */
export function fakeRepo(opts: FakeRepoOptions = {}): FakeRepo {
  let usesLeft = opts.usesLeft ?? 3;
  const charged = new Set<string>(); // (userId, threadId) grants for the fake's single day
  const calls = { isPremium: 0, consumeHelpUse: 0, aiMessagesToday: 0 };
  const consumed: { userId: string; threadId: string }[] = [];
  return {
    calls,
    consumed,
    async isPremium() {
      calls.isPremium++;
      return opts.premium ?? false;
    },
    async consumeHelpUse(userId, threadId, now) {
      calls.consumeHelpUse++;
      consumed.push({ userId, threadId });
      const resetsAt = opts.resetsAt ?? nextUtcMidnight(now);
      if (opts.premium) return { allowed: true, charged: false, remaining: null, resetsAt };
      const key = `${userId}:${threadId}`;
      if (charged.has(key)) return { allowed: true, charged: false, remaining: usesLeft, resetsAt };
      if (usesLeft <= 0) return { allowed: false, charged: false, remaining: 0, resetsAt };
      usesLeft--;
      charged.add(key);
      return { allowed: true, charged: true, remaining: usesLeft, resetsAt };
    },
    async aiMessagesToday() {
      calls.aiMessagesToday++;
      return opts.messagesToday ?? 0;
    },
  };
}
