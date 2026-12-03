const FALLBACK = "America/New_York";

/** True for any zone the runtime's Intl accepts (broader than Intl.supportedValuesOf). */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Initial select value: the browser's zone when it is valid IANA, else America/New_York. */
export function pickInitialTimezone(detected: string | undefined, supported: readonly string[]): string {
  if (detected && (supported.includes(detected) || isValidTimeZone(detected))) return detected;
  return FALLBACK;
}

/** Select options: the supported list plus the picked value and UTC, so the picked value is always selectable. */
export function timezoneOptions(supported: readonly string[], picked: string): string[] {
  return [...new Set([...supported, picked, "UTC"])].sort();
}
