import { randomBytes } from "node:crypto";
import { classroomConfig, cronSecret, parserConfig } from "./config";

// The real env proxy validates every required var and caches; swap in a plain mutable object.
const mockEnv = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock("@/lib/env", () => ({ env: mockEnv }));

beforeEach(() => {
  for (const k of Object.keys(mockEnv)) delete mockEnv[k];
  Object.assign(mockEnv, { CLAUDE_PARSE_MODEL: "claude-haiku-5-5", AI_BACKGROUND_DAILY_BUDGET_USD: 1 });
});

test("everything is null when unset", () => {
  expect(classroomConfig()).toBeNull();
  expect(parserConfig()).toBeNull();
  expect(cronSecret()).toBeNull();
});
test("classroomConfig is null unless all three Google vars are set", () => {
  Object.assign(mockEnv, { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" });
  expect(classroomConfig()).toBeNull();
});
test("parserConfig uses defaults and converts the budget to micro-USD", () => {
  mockEnv.ANTHROPIC_API_KEY = "sk-ant-x";
  expect(parserConfig()).toEqual({ apiKey: "sk-ant-x", model: "claude-haiku-5-5", dailyBudgetMicroUsd: 1_000_000 });
  Object.assign(mockEnv, { CLAUDE_PARSE_MODEL: "other-model", AI_BACKGROUND_DAILY_BUDGET_USD: 0.29 });
  expect(parserConfig()).toEqual({ apiKey: "sk-ant-x", model: "other-model", dailyBudgetMicroUsd: 290_000 });
});
test("classroomConfig returns the decoded key when all three are set", () => {
  const key = randomBytes(32);
  Object.assign(mockEnv, {
    GOOGLE_CLIENT_ID: "id",
    GOOGLE_CLIENT_SECRET: "secret",
    GOOGLE_TOKEN_KEY: key.toString("base64"),
  });
  const c = classroomConfig();
  expect(c?.clientId).toBe("id");
  expect(c?.clientSecret).toBe("secret");
  expect(c?.tokenKey.equals(key)).toBe(true);
});
test("cronSecret returns the secret", () => {
  mockEnv.CRON_SECRET = "x".repeat(32);
  expect(cronSecret()).toBe("x".repeat(32));
});
