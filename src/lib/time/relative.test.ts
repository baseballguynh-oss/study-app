import { expect, test } from "vitest";
import { timeAgo } from "./relative";

const NOW = new Date("2026-12-06T12:00:00.000Z");
const before = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

test.each([
  [0, "just now"],
  [59_000, "just now"],
  [60_000, "1 minute ago"],
  [59 * 60_000, "59 minutes ago"],
  [60 * 60_000, "1 hour ago"],
  [23 * 3_600_000 + 59 * 60_000, "23 hours ago"],
  [24 * 3_600_000, "1 day ago"],
  [10 * 86_400_000, "10 days ago"],
])("%i ms ago reads %s", (ms, text) => {
  expect(timeAgo(before(ms), NOW)).toBe(text);
});

test("a time in the future (clock skew) reads just now", () => {
  expect(timeAgo(new Date(NOW.getTime() + 5 * 60_000).toISOString(), NOW)).toBe("just now");
});
