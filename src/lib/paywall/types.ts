export interface PaywallRepo {
  isPremium(userId: string): Promise<boolean>;
  consumeHelpUse(
    userId: string,
    threadId: string,
    now: Date,
  ): Promise<{ allowed: boolean; charged: boolean; remaining: number | null; resetsAt: Date }>;
  aiMessagesToday(userId: string, now: Date): Promise<number>;
  refundHelpUse(userId: string, threadId: string, now: Date): Promise<boolean>;
  helpSessionMessages(userId: string, threadId: string, now: Date): Promise<number>;
  recordAiMessage(userId: string, inputTokens: number, outputTokens: number, now: Date): Promise<number>;
}

/** The request is malformed (thrown by a route's getThreadId); becomes 400 BAD_REQUEST. */
export class BadRequestError extends Error {
  constructor(message = "bad request") {
    super(message);
    this.name = "BadRequestError";
  }
}

/** The thread does not exist or is not the user's (Postgres P0002); becomes 404 THREAD_NOT_FOUND. */
export class ThreadNotFoundError extends Error {
  constructor(message = "thread not found") {
    super(message);
    this.name = "ThreadNotFoundError";
  }
}

export type UpgradeRequiredBody = {
  code: "UPGRADE_REQUIRED";
  reason: "DAILY_LIMIT" | "PREMIUM_FEATURE" | "SESSION_LIMIT";
  resetsAt?: string;
};

export type FairUseBody = { code: "FAIR_USE_LIMIT"; resetsAt: string };

export type GateResult =
  | { ok: true; premium: boolean; charged: boolean; remaining: number | null }
  | { ok: false; status: 402; body: UpgradeRequiredBody }
  | { ok: false; status: 429; body: FairUseBody };
