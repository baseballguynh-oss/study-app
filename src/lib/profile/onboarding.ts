import { isValidTimeZone } from "./timezone";

export type OnboardingInput = {
  ageConfirmed: boolean;
  timezone: string;
  displayName?: string;
};

export type OnboardingResult =
  | { ok: true; value: { timezone: string; displayName: string | null } }
  | { ok: false; error: "AGE_REQUIRED" | "INVALID_TIMEZONE" | "INVALID_NAME" };

const MAX_NAME_LENGTH = 60;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

export function validateOnboarding(input: OnboardingInput): OnboardingResult {
  if (!input.ageConfirmed) return { ok: false, error: "AGE_REQUIRED" };
  if (!isValidTimeZone(input.timezone)) return { ok: false, error: "INVALID_TIMEZONE" };
  const displayName = input.displayName?.trim() || null;
  if (displayName && (displayName.length > MAX_NAME_LENGTH || CONTROL_CHARS.test(displayName))) {
    return { ok: false, error: "INVALID_NAME" };
  }
  return { ok: true, value: { timezone: input.timezone, displayName } };
}
