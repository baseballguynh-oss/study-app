import { pickInitialTimezone } from "./timezone";

const supported = ["America/New_York", "America/Chicago", "America/Los_Angeles", "Asia/Kolkata", "UTC"];

test("returns detected zone when supported", () =>
  expect(pickInitialTimezone("America/Chicago", supported)).toBe("America/Chicago"));
test("maps legacy Asia/Calcutta", () =>
  expect(pickInitialTimezone("Asia/Calcutta", supported)).toBe("Asia/Kolkata"));
test("maps legacy US/* names", () => {
  expect(pickInitialTimezone("US/Eastern", supported)).toBe("America/New_York");
  expect(pickInitialTimezone("US/Pacific", supported)).toBe("America/Los_Angeles");
});
test("falls back to America/New_York for unknown or missing", () => {
  expect(pickInitialTimezone("Mars/Olympus", supported)).toBe("America/New_York");
  expect(pickInitialTimezone(undefined, supported)).toBe("America/New_York");
});
