import { env } from "@/lib/env";

export function helpConfig(): { apiKey: string; model: string } | null {
  if (!env.ANTHROPIC_API_KEY) return null;
  return { apiKey: env.ANTHROPIC_API_KEY, model: env.CLAUDE_HELP_MODEL };
}
