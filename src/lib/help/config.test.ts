import { vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});
async function load(key: string, model?: string) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service");
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_1");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_1");
  vi.stubEnv("STRIPE_PRICE_ID", "price_1");
  vi.stubEnv("APP_URL", "http://localhost:3000");
  vi.stubEnv("EMAIL_FROM", "a@b.c");
  vi.stubEnv("ANTHROPIC_API_KEY", key);
  vi.stubEnv("CLAUDE_HELP_MODEL", model ?? "");
  return (await import("./config")).helpConfig();
}
test("helpConfig null without ANTHROPIC_API_KEY", async () => {
  expect(await load("")).toBeNull();
});
test("helpConfig returns key and default model", async () => {
  expect(await load("k")).toEqual({ apiKey: "k", model: "claude-sonnet-5-5" });
  expect(await load("k", "claude-other")).toEqual({ apiKey: "k", model: "claude-other" });
});
