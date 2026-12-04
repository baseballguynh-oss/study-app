import { parseServerEnv } from "./env";
const valid = {
  NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_ROLE_KEY: "service",
  STRIPE_SECRET_KEY: "sk_test_123",
  STRIPE_WEBHOOK_SECRET: "whsec_123",
  STRIPE_PRICE_ID: "price_123",
  APP_URL: "http://localhost:3000",
  EMAIL_FROM: "Study App <hello@example.com>",
};
test("accepts a complete test-mode env", () => {
  expect(parseServerEnv(valid).STRIPE_PRICE_ID).toBe("price_123");
});
test("rejects live Stripe keys", () => {
  expect(() => parseServerEnv({ ...valid, STRIPE_SECRET_KEY: "sk_live_123" })).toThrow(/test mode/);
});
test("RESEND_API_KEY is optional (console email in dev)", () => {
  expect(parseServerEnv(valid).RESEND_API_KEY).toBeUndefined();
});
test("blank RESEND_API_KEY (from .env.example) is treated as unset", () => {
  expect(parseServerEnv({ ...valid, RESEND_API_KEY: "" }).RESEND_API_KEY).toBeUndefined();
});
test("APP_URL trailing slashes are stripped (no //billing/success)", () => {
  expect(parseServerEnv({ ...valid, APP_URL: "https://study.example.com/" }).APP_URL).toBe("https://study.example.com");
  expect(parseServerEnv({ ...valid, APP_URL: "https://study.example.com//" }).APP_URL).toBe("https://study.example.com");
  expect(parseServerEnv(valid).APP_URL).toBe("http://localhost:3000");
});
test("APP_URL must still be a URL", () => {
  expect(() => parseServerEnv({ ...valid, APP_URL: "not a url" })).toThrow(/APP_URL/);
});
