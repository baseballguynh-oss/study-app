export type OnboardingInput = {
  ageConfirmed: boolean;
  timezone: string;
  displayName?: string;
};

export type OnboardingResult =
  | { ok: true; value: { timezone: string; displayName: string | null } }
  | { ok: false; error: "AGE_REQUIRED" | "INVALID_TIMEZONE" };

function isValidTimeZone(tz: string): boolean {
  return tz === "UTC" || Intl.supportedValuesOf("timeZone").includes(tz);
}

export function validateOnboarding(input: OnboardingInput): OnboardingResult {
  if (!input.ageConfirmed) return { ok: false, error: "AGE_REQUIRED" };
  if (!isValidTimeZone(input.timezone)) return { ok: false, error: "INVALID_TIMEZONE" };
  const displayName = input.displayName?.trim() || null;
  return { ok: true, value: { timezone: input.timezone, displayName } };
}
