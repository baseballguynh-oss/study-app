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

const KEY32 = Buffer.alloc(32, 7).toString("base64");
test("new Classroom/AI/cron vars are optional with defaults", () => {
  const e = parseServerEnv(valid);
  expect(e.GOOGLE_CLIENT_ID).toBeUndefined();
  expect(e.ANTHROPIC_API_KEY).toBeUndefined();
  expect(e.CRON_SECRET).toBeUndefined();
  expect(e.CLAUDE_PARSE_MODEL).toBe("claude-haiku-5-5");
  expect(e.AI_BACKGROUND_DAILY_BUDGET_USD).toBe(1);
});
test("blank new vars (from .env.example) are treated as unset", () => {
  const e = parseServerEnv({
    ...valid,
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    GOOGLE_TOKEN_KEY: "",
    ANTHROPIC_API_KEY: "",
    CLAUDE_PARSE_MODEL: "",
    AI_BACKGROUND_DAILY_BUDGET_USD: "",
    CRON_SECRET: "",
  });
  expect(e.GOOGLE_TOKEN_KEY).toBeUndefined();
  expect(e.CLAUDE_PARSE_MODEL).toBe("claude-haiku-5-5");
  expect(e.AI_BACKGROUND_DAILY_BUDGET_USD).toBe(1);
});
test("all three Google vars together parse", () => {
  const e = parseServerEnv({ ...valid, GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s", GOOGLE_TOKEN_KEY: KEY32 });
  expect(e.GOOGLE_TOKEN_KEY).toBe(KEY32);
});
test("GOOGLE_TOKEN_KEY must decode to exactly 32 bytes", () => {
  const google = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s" };
  expect(() => parseServerEnv({ ...valid, ...google, GOOGLE_TOKEN_KEY: Buffer.alloc(16).toString("base64") })).toThrow(
    /GOOGLE_TOKEN_KEY/,
  );
  expect(() => parseServerEnv({ ...valid, ...google, GOOGLE_TOKEN_KEY: Buffer.alloc(33).toString("base64") })).toThrow(
    /GOOGLE_TOKEN_KEY/,
  );
});
test("setting only some Google vars fails", () => {
  const msg = /Set all of GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_TOKEN_KEY, or none/;
  expect(() => parseServerEnv({ ...valid, GOOGLE_CLIENT_ID: "id" })).toThrow(msg);
  expect(() => parseServerEnv({ ...valid, GOOGLE_CLIENT_ID: "id", GOOGLE_TOKEN_KEY: KEY32 })).toThrow(msg);
  expect(() => parseServerEnv({ ...valid, GOOGLE_CLIENT_SECRET: "s" })).toThrow(msg);
});
test("CRON_SECRET must be at least 32 chars", () => {
  expect(() => parseServerEnv({ ...valid, CRON_SECRET: "short" })).toThrow(/CRON_SECRET/);
  expect(parseServerEnv({ ...valid, CRON_SECRET: "x".repeat(32) }).CRON_SECRET).toBe("x".repeat(32));
});
test("AI_BACKGROUND_DAILY_BUDGET_USD is a non-negative number", () => {
  expect(parseServerEnv({ ...valid, AI_BACKGROUND_DAILY_BUDGET_USD: "2.5" }).AI_BACKGROUND_DAILY_BUDGET_USD).toBe(2.5);
  expect(parseServerEnv({ ...valid, AI_BACKGROUND_DAILY_BUDGET_USD: "0" }).AI_BACKGROUND_DAILY_BUDGET_USD).toBe(0);
  expect(() => parseServerEnv({ ...valid, AI_BACKGROUND_DAILY_BUDGET_USD: "-1" })).toThrow(/AI_BACKGROUND_DAILY_BUDGET_USD/);
  expect(() => parseServerEnv({ ...valid, AI_BACKGROUND_DAILY_BUDGET_USD: "abc" })).toThrow(/AI_BACKGROUND_DAILY_BUDGET_USD/);
  for (const bad of ["Infinity", "-Infinity", "NaN", "  ", "\t\n"]) {
    expect(() => parseServerEnv({ ...valid, AI_BACKGROUND_DAILY_BUDGET_USD: bad }), bad).toThrow(/AI_BACKGROUND_DAILY_BUDGET_USD/);
  }
});
test("CLAUDE_HELP_MODEL defaults to claude-sonnet-5-5", () => {
  expect(parseServerEnv(valid).CLAUDE_HELP_MODEL).toBe("claude-sonnet-5-5");
  expect(parseServerEnv({ ...valid, CLAUDE_HELP_MODEL: "" }).CLAUDE_HELP_MODEL).toBe("claude-sonnet-5-5");
  expect(parseServerEnv({ ...valid, CLAUDE_HELP_MODEL: "x" }).CLAUDE_HELP_MODEL).toBe("x");
});
