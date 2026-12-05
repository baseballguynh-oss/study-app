import { expect, test } from "vitest";
import { PLANNER_MESSAGES, validateAssignment, validateTest, validateTestDate } from "./inputs";

const TODAY = "2026-12-03";
const t = (over: Partial<Parameters<typeof validateTest>[0]> = {}) =>
  validateTest({ title: "Bio unit 3", testDate: TODAY, courseLabel: "", ...over }, TODAY);
const a = (over: Partial<Parameters<typeof validateAssignment>[0]> = {}, tz = "America/Los_Angeles") =>
  validateAssignment({ title: "Essay", dueDate: "2026-12-10", dueTime: "", courseLabel: "", ...over }, tz);

test("a test dated today is allowed; yesterday is in the past", () => {
  expect(t({ testDate: "2026-12-03" })).toEqual({
    ok: true,
    value: { title: "Bio unit 3", testDate: "2026-12-03", courseLabel: null },
  });
  expect(t({ testDate: "2026-12-02" })).toEqual({ ok: false, error: "DATE_IN_PAST" });
});

test("a test date up to 365 days out is allowed, one more day is too far", () => {
  expect(t({ testDate: "2027-12-03" }).ok).toBe(true);
  expect(t({ testDate: "2027-12-04" })).toEqual({ ok: false, error: "DATE_TOO_FAR" });
});

test.each(["2026-02-30", "", "12/03/2026", "2026-13-01", "not a date"])("%j is an invalid date", (d) => {
  expect(t({ testDate: d })).toEqual({ ok: false, error: "INVALID_DATE" });
});

test("validateTestDate applies the same rules", () => {
  expect(validateTestDate("2026-12-03", TODAY)).toEqual({ ok: true, value: "2026-12-03" });
  expect(validateTestDate("2026-12-02", TODAY)).toEqual({ ok: false, error: "DATE_IN_PAST" });
});

test("titles are trimmed, required, and capped at 120 characters for tests", () => {
  expect(t({ title: "  Quiz  " })).toMatchObject({ ok: true, value: { title: "Quiz" } });
  expect(t({ title: "   " })).toEqual({ ok: false, error: "TITLE_REQUIRED" });
  expect(t({ title: "x".repeat(120) }).ok).toBe(true);
  expect(t({ title: "x".repeat(121) })).toEqual({ ok: false, error: "TITLE_TOO_LONG" });
  expect(t({ title: "\u{1F600}".repeat(120) }).ok).toBe(true); // code points, like the database
});

test("assignment titles are capped at 200 characters", () => {
  expect(a({ title: "x".repeat(200) }).ok).toBe(true);
  expect(a({ title: "x".repeat(201) })).toEqual({ ok: false, error: "TITLE_TOO_LONG" });
  expect(a({ title: "" })).toEqual({ ok: false, error: "TITLE_REQUIRED" });
});

const BAD = ["a\u0000b", "a\nb", "a\tb", "a\u007fb", "a\u0085b", "a\u202eb", "a\u2066b", "a\u2069b", "a\u000bb"];
test.each(BAD)("titles and course labels reject hidden characters: %j", (s) => {
  expect(t({ title: s })).toEqual({ ok: false, error: "INVALID_TEXT" });
  expect(t({ courseLabel: s })).toEqual({ ok: false, error: "INVALID_TEXT" });
  expect(a({ title: s })).toEqual({ ok: false, error: "INVALID_TEXT" });
  expect(a({ courseLabel: s })).toEqual({ ok: false, error: "INVALID_TEXT" });
});

test("zero-width joiners stay allowed", () => {
  expect(t({ title: "a\u200db" }).ok).toBe(true);
});

test("a blank course label is null; a long one is rejected at 81", () => {
  expect(t({ courseLabel: "   " })).toMatchObject({ value: { courseLabel: null } });
  expect(t({ courseLabel: " Biology " })).toMatchObject({ value: { courseLabel: "Biology" } });
  expect(t({ courseLabel: "x".repeat(80) }).ok).toBe(true);
  expect(t({ courseLabel: "x".repeat(81) })).toEqual({ ok: false, error: "COURSE_TOO_LONG" });
  expect(a({ courseLabel: "x".repeat(81) })).toEqual({ ok: false, error: "COURSE_TOO_LONG" });
});

test("a blank due time means 23:59 in the student's zone", () => {
  expect(a()).toEqual({
    ok: true,
    value: { title: "Essay", dueAt: "2026-12-11T07:59:00.000Z", courseLabel: null },
  });
});

test("an explicit due time is used", () => {
  expect(a({ dueTime: "08:30" })).toMatchObject({ value: { dueAt: "2026-12-10T16:30:00.000Z" } });
  expect(a({ dueTime: "00:00" }).ok).toBe(true);
});

test.each(["24:00", "12:60", "7:30", "12", "ab:cd", "12:30:00"])("due time %j is invalid", (time) => {
  expect(a({ dueTime: time })).toEqual({ ok: false, error: "INVALID_TIME" });
});

test.each(["2026-02-30", "", "tomorrow"])("due date %j is invalid and never throws", (d) => {
  expect(a({ dueDate: d })).toEqual({ ok: false, error: "INVALID_DATE" });
});

test("past due dates are allowed; an invalid zone falls back to UTC", () => {
  expect(a({ dueDate: "2020-01-01" }).ok).toBe(true);
  expect(a({}, "Not/AZone")).toMatchObject({ value: { dueAt: "2026-12-10T23:59:00.000Z" } });
});

test("every message matches the spec", () => {
  expect(PLANNER_MESSAGES).toEqual({
    TITLE_REQUIRED: "Give it a name.",
    TITLE_TOO_LONG: "That name is too long.",
    INVALID_TEXT: "Remove hidden special characters and try again.",
    INVALID_DATE: "Pick a real date.",
    DATE_IN_PAST: "That date has already passed.",
    DATE_TOO_FAR: "Pick a date within the next year.",
    INVALID_TIME: "Pick a real time.",
    COURSE_TOO_LONG: "Course names can be up to 80 characters.",
    NOT_FOUND: "That item no longer exists.",
    READ_ONLY: "This assignment comes from Google Classroom, so its title and due date can't be changed here.",
    UNEXPECTED: "Something went wrong. Please try again.",
  });
});
