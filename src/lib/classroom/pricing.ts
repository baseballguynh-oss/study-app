/** USD per million tokens. */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};
const FALLBACK = { input: 5, output: 25 };

/** Cost in micro-dollars, rounded up. USD per million tokens equals micro-USD per token. */
export function costMicroUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = PRICES[model] ?? FALLBACK;
  // Work in integer units of 1e-8 USD-per-token-million to avoid float drift: price*100 is an integer for these rates.
  const scaled = Math.round(p.input * 100) * inputTokens + Math.round(p.output * 100) * outputTokens;
  return Math.ceil(scaled / 100);
}
