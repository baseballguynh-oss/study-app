import { validateOnboarding } from "./onboarding";

test("requires age confirmation", () =>
  expect(validateOnboarding({ ageConfirmed: false, timezone: "America/Chicago" })).toEqual({
    ok: false,
    error: "AGE_REQUIRED",
  }));
test("rejects unknown time zones", () =>
  expect(validateOnboarding({ ageConfirmed: true, timezone: "Mars/Olympus" })).toEqual({
    ok: false,
    error: "INVALID_TIMEZONE",
  }));
test("trims display name, empty becomes null", () =>
  expect(
    validateOnboarding({ ageConfirmed: true, timezone: "America/New_York", displayName: "  " }),
  ).toEqual({ ok: true, value: { timezone: "America/New_York", displayName: null } }));
test("accepts UTC and keeps a trimmed name", () =>
  expect(validateOnboarding({ ageConfirmed: true, timezone: "UTC", displayName: " Sam " })).toEqual({
    ok: true,
    value: { timezone: "UTC", displayName: "Sam" },
  }));

test.each(["America/Indiana/Indianapolis", "Asia/Kolkata", "America/Kentucky/Louisville", "Europe/Kyiv"])(
  "accepts valid IANA zone %s",
  (timezone) => expect(validateOnboarding({ ageConfirmed: true, timezone }).ok).toBe(true),
);
test("rejects names over 60 characters", () =>
  expect(validateOnboarding({ ageConfirmed: true, timezone: "UTC", displayName: "a".repeat(61) })).toEqual({
    ok: false,
    error: "INVALID_NAME",
  }));
test("accepts a 60 character name", () =>
  expect(validateOnboarding({ ageConfirmed: true, timezone: "UTC", displayName: "a".repeat(60) }).ok).toBe(true));
test("rejects control characters in names", () =>
  expect(validateOnboarding({ ageConfirmed: true, timezone: "UTC", displayName: "Sam\r\nBcc: x" })).toEqual({
    ok: false,
    error: "INVALID_NAME",
  }));
