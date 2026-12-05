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

test("localTimeOf gives 24-hour HH:MM in the zone", async () => {
  const { localTimeOf } = await import("./local");
  expect(localTimeOf(new Date("2026-12-05T04:59:00Z"), "America/New_York")).toBe("23:59");
  expect(localTimeOf(new Date("2026-12-05T05:00:00Z"), "America/New_York")).toBe("00:00");
  expect(localTimeOf(new Date("2026-12-05T12:05:00Z"), "UTC")).toBe("12:05");
});

test("localTimeOf follows the offset across the New York DST changes", async () => {
  const { localTimeOf } = await import("./local");
  // Spring forward 2026-03-08: 07:00Z is 03:00 EDT, 06:59Z is 01:59 EST.
  expect(localTimeOf(new Date("2026-03-08T06:59:00Z"), "America/New_York")).toBe("01:59");
  expect(localTimeOf(new Date("2026-03-08T07:00:00Z"), "America/New_York")).toBe("03:00");
  // Fall back 2026-11-01: 05:30Z is 01:30 EDT, 06:30Z is 01:30 EST.
  expect(localTimeOf(new Date("2026-11-01T05:30:00Z"), "America/New_York")).toBe("01:30");
  expect(localTimeOf(new Date("2026-11-01T06:30:00Z"), "America/New_York")).toBe("01:30");
});

test("timeLabelOf gives h:mm AM/PM with a plain space", async () => {
  const { timeLabelOf } = await import("./local");
  expect(timeLabelOf(new Date("2026-12-05T04:59:00Z"), "America/New_York")).toBe("11:59 PM");
  expect(timeLabelOf(new Date("2026-12-05T05:00:00Z"), "America/New_York")).toBe("12:00 AM");
  expect(timeLabelOf(new Date("2026-12-05T17:05:00Z"), "UTC")).toBe("5:05 PM");
  expect(timeLabelOf(new Date("2026-12-05T12:00:00Z"), "UTC")).toBe("12:00 PM");
});
