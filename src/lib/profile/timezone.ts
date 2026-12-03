const FALLBACK = "America/New_York";

const LEGACY_ALIASES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "US/Eastern": "America/New_York",
  "US/Central": "America/Chicago",
  "US/Mountain": "America/Denver",
  "US/Pacific": "America/Los_Angeles",
  "US/Alaska": "America/Anchorage",
  "US/Hawaii": "Pacific/Honolulu",
  "US/Arizona": "America/Phoenix",
};

function canonical(tz: string): string | undefined {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/** Pick the select's initial value from the browser-detected zone and the list of offered zones. */
export function pickInitialTimezone(detected: string | undefined, supported: readonly string[]): string {
  if (!detected) return FALLBACK;
  if (supported.includes(detected)) return detected;
  const alias = LEGACY_ALIASES[detected];
  if (alias && supported.includes(alias)) return alias;
  const canon = canonical(detected);
  if (canon && supported.includes(canon)) return canon;
  return FALLBACK;
}
