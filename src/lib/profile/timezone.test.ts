import { pickInitialTimezone, timezoneOptions } from "./timezone";

const supported = ["America/New_York", "America/Chicago", "Asia/Kolkata", "UTC"];

test("keeps a supported detected zone", () =>
  expect(pickInitialTimezone("America/Chicago", supported)).toBe("America/Chicago"));
test("keeps a valid IANA zone even when the list lacks it", () => {
  expect(pickInitialTimezone("America/Indiana/Indianapolis", supported)).toBe("America/Indiana/Indianapolis");
  expect(pickInitialTimezone("Asia/Calcutta", supported)).toBe("Asia/Calcutta");
});
test("falls back to America/New_York for invalid or missing", () => {
  expect(pickInitialTimezone("Mars/Olympus", supported)).toBe("America/New_York");
  expect(pickInitialTimezone(undefined, supported)).toBe("America/New_York");
});
test("options always contain the picked value and UTC, without duplicates", () => {
  for (const picked of ["America/Indiana/Indianapolis", "America/New_York", "UTC"]) {
    const opts = timezoneOptions(["America/Chicago"], picked);
    expect(opts).toContain(picked);
    expect(opts).toContain("UTC");
    expect(new Set(opts).size).toBe(opts.length);
  }
  expect(timezoneOptions(["America/Chicago"], "America/New_York")).toContain("America/New_York");
});
