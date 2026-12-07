import { getURLFromRedirectError } from "next/dist/client/components/redirect";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { beforeEach, expect, test, vi } from "vitest";

const getCurrentUserId = vi.fn(async (): Promise<string | null> => "user-1");
vi.mock("@/lib/supabase/server", () => ({ getCurrentUserId: () => getCurrentUserId() }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({}) }));
const completeOnboarding = vi.fn();
vi.mock("@/lib/profile/save-onboarding", () => ({ completeOnboarding: (...a: unknown[]) => completeOnboarding(...a) }));
let classroomConfigured = true;
vi.mock("@/lib/classroom/config", () => ({
  classroomConfig: () => (classroomConfigured ? { clientId: "id", clientSecret: "secret", tokenKey: Buffer.alloc(32) } : null),
}));

import { saveOnboarding } from "./actions";

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const valid = () => form({ ageConfirmed: "on", timezone: "America/New_York", displayName: "Sam" });

async function redirectUrl(p: Promise<unknown>): Promise<string | null> {
  const err = await p.catch((e: unknown) => e);
  return isRedirectError(err) ? getURLFromRedirectError(err) : null;
}

beforeEach(() => {
  getCurrentUserId.mockReset().mockResolvedValue("user-1");
  completeOnboarding.mockReset();
  classroomConfigured = true;
});

test.each(["saved", "already_onboarded"])("a %s profile continues to the Classroom welcome step", async (result) => {
  completeOnboarding.mockResolvedValue(result);
  expect(await redirectUrl(saveOnboarding({ error: null }, valid()))).toBe("/settings/classroom?welcome=1");
});

test.each(["saved", "already_onboarded"])("a %s profile skips the Classroom step when Classroom isn't set up", async (result) => {
  classroomConfigured = false;
  completeOnboarding.mockResolvedValue(result);
  expect(await redirectUrl(saveOnboarding({ error: null }, valid()))).toBe("/dashboard");
});

test("a failed save stays on the form with an error", async () => {
  completeOnboarding.mockResolvedValue("error");
  expect(await saveOnboarding({ error: null }, valid())).toEqual({ error: "Could not save your profile. Please try again." });
});

test("signed out goes to /login without saving", async () => {
  getCurrentUserId.mockResolvedValue(null);
  expect(await redirectUrl(saveOnboarding({ error: null }, valid()))).toBe("/login");
  expect(completeOnboarding).not.toHaveBeenCalled();
});
