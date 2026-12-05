import { isValidTimeZone } from "@/lib/profile/timezone";

const DAY_MS = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The zone if it is a named zone the runtime accepts, else UTC. Intl accepts fixed offsets like "+05:00", which are not named zones, so those fall back too. */
export function resolveTimeZone(tz: string | null | undefined): string {
  return tz && !/^[+-]/.test(tz) && isValidTimeZone(tz) ? tz : "UTC";
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The wall-clock fields of an instant in a zone, as a UTC-epoch number (same fields, read as if UTC). */
function wallAsUtcMs(ms: number, timeZone: string): number {
  const p: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(ms))) {
    if (part.type !== "literal") p[part.type] = Number(part.value);
  }
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** Zone offset from UTC in ms at an instant (wall time minus UTC time). */
function offsetAt(ms: number, timeZone: string): number {
  return wallAsUtcMs(ms - (ms % 1000), timeZone) - (ms - (ms % 1000));
}

/** The calendar date (YYYY-MM-DD) of an instant in the given zone. */
export function localDateOf(instant: Date, timeZone: string): string {
  return new Date(wallAsUtcMs(instant.getTime(), timeZone)).toISOString().slice(0, 10);
}

export function isValidDateString(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === s;
}

/** Calendar-day arithmetic on YYYY-MM-DD strings (no zone involved). */
export function addDays(date: string, days: number): string {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`Invalid date: ${date}`);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days)).toISOString().slice(0, 10);
}

/**
 * The instant at which the zone's wall clock reads `date` `time` (HH:MM).
 * Repeated hour (fall back) -> the earlier instant. Skipped hour (spring forward) -> interpreted with the
 * offset in effect before the change, so the result lands after the gap.
 */
export function zonedDateTimeToUtc(date: string, time: string, timeZone: string): Date {
  const dm = DATE_RE.exec(date);
  const tm = /^(\d{2}):(\d{2})$/.exec(time);
  if (!dm || !tm) throw new Error(`Invalid date/time: ${date} ${time}`);
  const naive = Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]));
  const before = offsetAt(naive - DAY_MS, timeZone);
  const after = offsetAt(naive + DAY_MS, timeZone);
  const matches = [...new Set([before, after])]
    .map((o) => naive - o)
    .filter((t) => wallAsUtcMs(t, timeZone) === naive);
  return new Date(matches.length ? Math.min(...matches) : naive - before);
}

/** "Today", "Tomorrow", else e.g. "Thursday, Dec 10". */
export function dayLabel(date: string, today: string): string {
  if (date === today) return "Today";
  if (date === addDays(today, 1)) return "Tomorrow";
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`Invalid date: ${date}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" }).format(d);
}

/** The wall-clock time of an instant in a zone as 24-hour "HH:MM". Read from the numeric fields, so no locale spacing is involved. */
export function localTimeOf(instant: Date, timeZone: string): string {
  return new Date(wallAsUtcMs(instant.getTime(), timeZone)).toISOString().slice(11, 16);
}

/** "5:05 PM" for an instant in a zone, with a plain space. */
export function timeLabelOf(instant: Date, timeZone: string): string {
  const [h, m] = localTimeOf(instant, timeZone).split(":").map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
