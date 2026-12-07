import { env } from "@/lib/env";

export function classroomConfig(): { clientId: string; clientSecret: string; tokenKey: Buffer } | null {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_TOKEN_KEY } = env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_TOKEN_KEY) return null;
  return { clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET, tokenKey: Buffer.from(GOOGLE_TOKEN_KEY, "base64") };
}

export function parserConfig(): { apiKey: string; model: string; dailyBudgetMicroUsd: number } | null {
  if (!env.ANTHROPIC_API_KEY) return null;
  return {
    apiKey: env.ANTHROPIC_API_KEY,
    model: env.CLAUDE_PARSE_MODEL,
    dailyBudgetMicroUsd: Math.round(env.AI_BACKGROUND_DAILY_BUDGET_USD * 1_000_000),
  };
}

export function cronSecret(): string | null {
  return env.CRON_SECRET ?? null;
}
