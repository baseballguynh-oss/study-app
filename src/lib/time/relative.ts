const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"} ago`;

/** "just now", "5 minutes ago", "1 hour ago", "3 days ago". Computed on the server, so it is stable per render. */
export function timeAgo(isoTime: string, now: Date): string {
  const ms = now.getTime() - Date.parse(isoTime);
  if (!(ms >= MINUTE)) return "just now"; // also a future time (clock skew) or an unparseable one
  if (ms < HOUR) return unit(Math.floor(ms / MINUTE), "minute");
  if (ms < DAY) return unit(Math.floor(ms / HOUR), "hour");
  return unit(Math.floor(ms / DAY), "day");
}
