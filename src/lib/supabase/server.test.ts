
import { getUserAccess } from "./server";

const state = vi.hoisted(() => ({
  user: { data: { user: null as { id: string } | null }, error: null as unknown },
  profile: { data: null as unknown, error: null as unknown },
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));
vi.mock("@/lib/env", () => ({ publicEnv: { NEXT_PUBLIC_SUPABASE_URL: "http://x", NEXT_PUBLIC_SUPABASE_ANON_KEY: "k" } }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => state.user },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => state.profile }) }) }),
  }),
}));

beforeEach(() => {
  state.user = { data: { user: { id: "u" } }, error: null };
  state.profile = { data: { onboarded_at: "2026-12-03T00:00:00Z" }, error: null };
});

test("onboarded user is ok", async () => {
  expect(await getUserAccess()).toEqual({ kind: "ok", userId: "u" });
});
test("no-session auth error is signed_out", async () => {
  state.user = { data: { user: null }, error: { name: "AuthSessionMissingError" } };
  expect(await getUserAccess()).toEqual({ kind: "signed_out" });
});
test("auth outage throws instead of reporting signed_out", async () => {
  state.user = { data: { user: null }, error: { name: "AuthRetryableFetchError", status: 0 } };
  await expect(getUserAccess()).rejects.toThrow();
});
test("profile query error throws instead of reporting not_onboarded", async () => {
  state.profile = { data: null, error: { message: "db down" } };
  await expect(getUserAccess()).rejects.toThrow("db down");
});
test("missing profile row is not_onboarded", async () => {
  state.profile = { data: null, error: null };
  expect(await getUserAccess()).toEqual({ kind: "not_onboarded", userId: "u" });
});
