import { COMMON_MESSAGES } from "@/lib/messages";
import type { Result } from "@/lib/result";
import { codePointLength, hasUnsafeText } from "@/lib/text/safety";
import { addDays, isValidDateString, resolveTimeZone, zonedDateTimeToUtc } from "@/lib/time/local";

export type PlannerErrorCode =
  | "TITLE_REQUIRED"
  | "TITLE_TOO_LONG"
  | "INVALID_TEXT"
  | "INVALID_DATE"
  | "DATE_IN_PAST"
  | "DATE_TOO_FAR"
  | "INVALID_TIME"
  | "COURSE_TOO_LONG"
  | "NOT_FOUND"
  | "READ_ONLY"
  | "UNEXPECTED";

export const PLANNER_MESSAGES: Record<PlannerErrorCode, string> = {
  TITLE_REQUIRED: "Give it a name.",
  TITLE_TOO_LONG: "That name is too long.",
  INVALID_DATE: "Pick a real date.",
  DATE_IN_PAST: "That date has already passed.",
  DATE_TOO_FAR: "Pick a date within the next year.",
  INVALID_TIME: "Pick a real time.",
  COURSE_TOO_LONG: "Course names can be up to 80 characters.",
  READ_ONLY: "This assignment comes from Google Classroom, so its title and due date can't be changed here.",
  ...COMMON_MESSAGES,
};

const TEST_TITLE_MAX = 120;
const ASSIGNMENT_TITLE_MAX = 200;
const COURSE_MAX = 80;
const MAX_DAYS_AHEAD = 365;
const DEFAULT_DUE_TIME = "23:59";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

type TextError = "TITLE_REQUIRED" | "TITLE_TOO_LONG" | "INVALID_TEXT" | "COURSE_TOO_LONG";

function validateText(
  rawTitle: string,
  rawCourse: string,
  titleMax: number,
): Result<{ title: string; courseLabel: string | null }, TextError> {
  const title = rawTitle.trim();
  if (title === "") return { ok: false, error: "TITLE_REQUIRED" };
  // Check the raw text: trim() would silently drop edge characters like \v and \f before they were checked.
  if (hasUnsafeText(rawTitle) || hasUnsafeText(rawCourse)) return { ok: false, error: "INVALID_TEXT" };
  if (codePointLength(title) > titleMax) return { ok: false, error: "TITLE_TOO_LONG" };
  const course = rawCourse.trim();
  if (codePointLength(course) > COURSE_MAX) return { ok: false, error: "COURSE_TOO_LONG" };
  return { ok: true, value: { title, courseLabel: course === "" ? null : course } };
}

export type DateError = "INVALID_DATE" | "DATE_IN_PAST" | "DATE_TOO_FAR";

/** A test date: a real calendar date, from today up to a year ahead. `today` is the student's local date. */
export function validateTestDate(testDate: string, today: string): Result<string, DateError> {
  if (!isValidDateString(testDate)) return { ok: false, error: "INVALID_DATE" };
  if (testDate < today) return { ok: false, error: "DATE_IN_PAST" };
  if (testDate > addDays(today, MAX_DAYS_AHEAD)) return { ok: false, error: "DATE_TOO_FAR" };
  return { ok: true, value: testDate };
}

export type TestValidationError = TextError | DateError;

export function validateTest(
  raw: { title: string; testDate: string; courseLabel: string },
  today: string,
): Result<{ title: string; testDate: string; courseLabel: string | null }, TestValidationError> {
  const text = validateText(raw.title, raw.courseLabel, TEST_TITLE_MAX);
  if (!text.ok) return text;
  const date = validateTestDate(raw.testDate, today);
  if (!date.ok) return date;
  return { ok: true, value: { ...text.value, testDate: date.value } };
}

export type AssignmentValidationError = TextError | "INVALID_DATE" | "INVALID_TIME";

export function validateAssignment(
  raw: { title: string; dueDate: string; dueTime: string; courseLabel: string },
  timeZone: string,
): Result<{ title: string; dueAt: string; courseLabel: string | null }, AssignmentValidationError> {
  const text = validateText(raw.title, raw.courseLabel, ASSIGNMENT_TITLE_MAX);
  if (!text.ok) return text;
  // Both checks come before zonedDateTimeToUtc, which throws on malformed input.
  if (!isValidDateString(raw.dueDate)) return { ok: false, error: "INVALID_DATE" };
  const time = raw.dueTime.trim() === "" ? DEFAULT_DUE_TIME : raw.dueTime.trim();
  if (!TIME_RE.test(time)) return { ok: false, error: "INVALID_TIME" };
  const dueAt = zonedDateTimeToUtc(raw.dueDate, time, resolveTimeZone(timeZone)).toISOString();
  return { ok: true, value: { ...text.value, dueAt } };
}
