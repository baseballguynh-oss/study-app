export interface PaywallRepo {
  isPremium(userId: string): Promise<boolean>;
  consumeHelpUse(
    userId: string,
    threadId: string,
    now: Date,
  ): Promise<{ allowed: boolean; charged: boolean; remaining: number | null; resetsAt: Date }>;
  aiMessagesToday(userId: string, now: Date): Promise<number>;
}

export type UpgradeRequiredBody = {
  code: "UPGRADE_REQUIRED";
  reason: "DAILY_LIMIT" | "PREMIUM_FEATURE";
  resetsAt?: string;
};

export type FairUseBody = { code: "FAIR_USE_LIMIT"; resetsAt: string };

export type GateResult =
  | { ok: true; premium: boolean; charged: boolean; remaining: number | null }
  | { ok: false; status: 402; body: UpgradeRequiredBody }
  | { ok: false; status: 429; body: FairUseBody };
