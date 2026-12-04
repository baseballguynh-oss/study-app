import { localDateOf, resolveTimeZone } from "@/lib/time/local";
import {
  validateAssignment,
  validateTest,
  validateTestDate,
  type AssignmentValidationError,
  type DateError,
  type TestValidationError,
} from "./inputs";
import type { Assignment, PlannerRepo, PlannerTest } from "./types";

export type ServiceResult<T, E extends string> = { ok: true; value: T } | { ok: false; error: E };

/** `timeZone` is the student's profile zone (an invalid or empty one reads as UTC); `now` is the request time. */
export type PlannerContext = { timeZone: string; now: Date };

const todayOf = (ctx: PlannerContext) => localDateOf(ctx.now, resolveTimeZone(ctx.timeZone));
const found = <T>(row: T | null): ServiceResult<T, "NOT_FOUND"> =>
  row ? { ok: true, value: row } : { ok: false, error: "NOT_FOUND" };

type RawTest = { title: string; testDate: string; courseLabel: string };
type RawAssignment = { title: string; dueDate: string; dueTime: string; courseLabel: string };

export async function addTest(
  repo: PlannerRepo,
  userId: string,
  raw: RawTest,
  ctx: PlannerContext,
): Promise<ServiceResult<PlannerTest, TestValidationError>> {
  const v = validateTest(raw, todayOf(ctx));
  if (!v.ok) return v;
  return { ok: true, value: await repo.createTest(userId, v.value) };
}

export async function editTest(
  repo: PlannerRepo,
  userId: string,
  id: string,
  raw: RawTest,
  ctx: PlannerContext,
): Promise<ServiceResult<PlannerTest, TestValidationError | "NOT_FOUND">> {
  const v = validateTest(raw, todayOf(ctx));
  if (!v.ok) return v;
  return found(await repo.updateTest(userId, id, v.value));
}

/**
 * Confirm a detected test, optionally with a corrected date. With a date, status and date change in ONE update:
 * updating the date first would leave the row a candidate, which the database rejects.
 */
export async function confirmTest(
  repo: PlannerRepo,
  userId: string,
  id: string,
  newDate: string | null,
  ctx: PlannerContext,
): Promise<ServiceResult<PlannerTest, DateError | "NOT_FOUND">> {
  if (newDate === null) return found(await repo.setTestStatus(userId, id, "confirmed"));
  const v = validateTestDate(newDate, todayOf(ctx));
  if (!v.ok) return v;
  return found(await repo.setTestStatus(userId, id, "confirmed", v.value));
}

export async function dismissTest(
  repo: PlannerRepo,
  userId: string,
  id: string,
): Promise<ServiceResult<PlannerTest, "NOT_FOUND">> {
  return found(await repo.setTestStatus(userId, id, "dismissed"));
}

export async function deleteTest(repo: PlannerRepo, userId: string, id: string): Promise<ServiceResult<true, "NOT_FOUND">> {
  return (await repo.deleteTest(userId, id)) ? { ok: true, value: true } : { ok: false, error: "NOT_FOUND" };
}

export async function addAssignment(
  repo: PlannerRepo,
  userId: string,
  raw: RawAssignment,
  ctx: PlannerContext,
): Promise<ServiceResult<Assignment, AssignmentValidationError>> {
  const v = validateAssignment(raw, resolveTimeZone(ctx.timeZone));
  if (!v.ok) return v;
  return { ok: true, value: await repo.createAssignment(userId, v.value) };
}

export async function editAssignment(
  repo: PlannerRepo,
  userId: string,
  id: string,
  raw: RawAssignment,
  ctx: PlannerContext,
): Promise<ServiceResult<Assignment, AssignmentValidationError | "NOT_FOUND">> {
  const v = validateAssignment(raw, resolveTimeZone(ctx.timeZone));
  if (!v.ok) return v;
  return found(await repo.updateAssignment(userId, id, v.value));
}

export async function setAssignmentDone(
  repo: PlannerRepo,
  userId: string,
  id: string,
  done: boolean,
  ctx: PlannerContext,
): Promise<ServiceResult<Assignment, "NOT_FOUND">> {
  return found(await repo.setAssignmentCompleted(userId, id, done ? ctx.now.toISOString() : null));
}

export async function deleteAssignment(
  repo: PlannerRepo,
  userId: string,
  id: string,
): Promise<ServiceResult<true, "NOT_FOUND">> {
  return (await repo.deleteAssignment(userId, id)) ? { ok: true, value: true } : { ok: false, error: "NOT_FOUND" };
}
