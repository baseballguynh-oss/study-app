import { expect, test } from "vitest";
import { addDays, dayLabel, isValidDateString, localDateOf, resolveTimeZone, zonedDateTimeToUtc } from "./local";

test("resolveTimeZone falls back to UTC", () => {
  expect(resolveTimeZone("America/Chicago")).toBe("America/Chicago");
  for (const bad of [null, undefined, "", "Mars/Olympus", "+05:00"]) expect(resolveTimeZone(bad)).toBe("UTC");
});
test("localDateOf uses the student's zone", () => {
  expect(localDateOf(new Date("2026-12-04T07:30:00Z"), "America/Los_Angeles")).toBe("2026-12-03");
  expect(localDateOf(new Date("2026-12-04T07:30:00Z"), "UTC")).toBe("2026-12-04");
});
test("addDays crosses months, years and leap days", () => {
  expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
});
test("isValidDateString rejects impossible dates", () => {
  expect(isValidDateString("2026-02-28")).toBe(true);
  for (const bad of ["2026-02-30", "2026-13-01", "26-1-1", "", "2026-02-28T00:00"]) expect(isValidDateString(bad)).toBe(false);
});
test.each([
  ["2026-12-10", "23:59", "America/Los_Angeles", "2026-12-11T07:59:00.000Z"],
  ["2026-07-01", "09:00", "UTC", "2026-07-01T09:00:00.000Z"],
  ["2027-03-14", "02:30", "America/New_York", "2027-03-14T07:30:00.000Z"], // missing hour -> moves forward
  ["2027-11-07", "01:30", "America/New_York", "2027-11-07T05:30:00.000Z"], // repeated hour -> earlier one
])("zonedDateTimeToUtc(%s %s %s)", (d, t, tz, want) => {
  expect(zonedDateTimeToUtc(d, t, tz).toISOString()).toBe(want);
});
test("dayLabel", () => {
  expect(dayLabel("2026-12-04", "2026-12-04")).toBe("Today");
  expect(dayLabel("2026-12-05", "2026-12-04")).toBe("Tomorrow");
  expect(dayLabel("2026-12-10", "2026-12-04")).toBe("Thursday, Dec 10");
});
