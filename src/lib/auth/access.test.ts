import { accessDeniedResponse, accessFrom, classifyAuthError } from "./access";

test("signed out when there is no user", () => expect(accessFrom(null, null)).toEqual({ kind: "signed_out" }));
test("missing profile counts as not onboarded", () =>
  expect(accessFrom({ id: "u1" }, null)).toEqual({ kind: "not_onboarded", userId: "u1" }));
test("profile without onboarded_at is not onboarded", () =>
  expect(accessFrom({ id: "u1" }, { onboarded_at: null })).toEqual({ kind: "not_onboarded", userId: "u1" }));
test("onboarded user is ok", () =>
  expect(accessFrom({ id: "u1" }, { onboarded_at: "2026-12-03T00:00:00Z" })).toEqual({ kind: "ok", userId: "u1" }));

test("signed out -> 401 SIGNED_OUT", async () => {
  const r = accessDeniedResponse({ kind: "signed_out" });
  expect(r.status).toBe(401);
  expect(await r.json()).toEqual({ code: "SIGNED_OUT" });
});
test("not onboarded -> 403 ONBOARDING_REQUIRED", async () => {
  const r = accessDeniedResponse({ kind: "not_onboarded", userId: "u1" });
  expect(r.status).toBe(403);
  expect(await r.json()).toEqual({ code: "ONBOARDING_REQUIRED" });
});

test.each([
  [null, "none"],
  [{ name: "AuthSessionMissingError" }, "signed_out"],
  [{ name: "AuthApiError", status: 400 }, "signed_out"],
  [{ name: "AuthApiError", status: 401 }, "signed_out"],
  [{ name: "AuthApiError", status: 403 }, "signed_out"],
  [{ name: "AuthApiError", status: 500 }, "throw"],
  [{ name: "AuthApiError", status: 503 }, "throw"],
  [{ name: "AuthRetryableFetchError", status: 0 }, "throw"],
  [{ name: "AuthUnknownError" }, "throw"],
] as const)("classifyAuthError(%j) -> %s", (err, expected) => expect(classifyAuthError(err)).toBe(expected));
