import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test } from "vitest";
import { supabasePlannerRepo } from "./supabase-repo";

// A client that fails the test if anything queries it: a forged non-uuid id must not reach the database.
const trap = new Proxy(
  {},
  {
    get(_t, prop) {
      if (prop === "from" || prop === "rpc") {
        return () => {
          throw new Error(`unexpected ${String(prop)}() call`);
        };
      }
      return undefined;
    },
  },
) as unknown as SupabaseClient;

const repo = supabasePlannerRepo(trap);
const U = "00000000-0000-4000-8000-000000000001";
const testInput = { title: "t", testDate: "2026-12-10", courseLabel: null };
const asgInput = { title: "a", dueAt: "2026-12-10T23:59:00.000Z", courseLabel: null };

test("regression: a non-uuid id reads as not found without querying", async () => {
  expect(await repo.getTest(U, "nope")).toBeNull();
  expect(await repo.updateTest(U, "nope", testInput)).toBeNull();
  expect(await repo.setTestStatus(U, "nope", "confirmed")).toBeNull();
  expect(await repo.setTestStatus(U, "nope", "confirmed", "2026-12-10")).toBeNull();
  expect(await repo.setTestStatus(U, "nope", "dismissed")).toBeNull();
  expect(await repo.deleteTest(U, "nope")).toBe(false);
  expect(await repo.updateAssignment(U, "nope", asgInput)).toBeNull();
  expect(await repo.setAssignmentCompleted(U, "nope", null)).toBeNull();
  expect(await repo.setAssignmentCompleted(U, "nope", "2026-12-04T07:30:00.000Z")).toBeNull();
  expect(await repo.deleteAssignment(U, "nope")).toBe(false);
  expect(await repo.hideAssignment(U, "nope")).toBe(false);
  expect(await repo.getAssignment(U, "nope")).toBeNull();
});

test("an unexpected database error is thrown with its Postgres code attached", async () => {
  const failing = {
    from: () => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "gte", "in", "order"]) q[m] = () => q;
      q.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: { message: "boom", code: "XX000" } });
      return q;
    },
  } as unknown as SupabaseClient;
  const err = await supabasePlannerRepo(failing)
    .listTests(U, { fromDate: "2026-12-04", statuses: ["confirmed"] })
    .catch((e: unknown) => e);
  expect((err as { code?: string }).code).toBe("XX000");
});

test("listAssignments filters by user and dueFrom; includeIncompleteBefore adds an or() for incomplete rows", async () => {
  const calls: [string, ...unknown[]][] = [];
  const recorder = {
    from: (table: string) => {
      calls.push(["from", table]);
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "gte", "or", "order"]) {
        q[m] = (...args: unknown[]) => (calls.push([m, ...args]), q);
      }
      q.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
      return q;
    },
  } as unknown as SupabaseClient;
  const r = supabasePlannerRepo(recorder);

  await r.listAssignments(U, { dueFrom: "2026-11-04T07:30:00.000Z" });
  expect(calls.filter(([m]) => m === "eq")).toEqual([["eq", "user_id", U]]);
  expect(calls.filter(([m]) => m === "is")).toEqual([["is", "hidden_at", null]]);
  expect(calls.filter(([m]) => m === "gte")).toEqual([["gte", "due_at", "2026-11-04T07:30:00.000Z"]]);
  expect(calls.some(([m]) => m === "or")).toBe(false);

  calls.length = 0;
  await r.listAssignments(U, { dueFrom: "2026-11-04T07:30:00.000Z", includeIncompleteBefore: true });
  expect(calls.filter(([m]) => m === "eq")).toEqual([["eq", "user_id", U]]);
  expect(calls.filter(([m]) => m === "or")).toEqual([["or", 'due_at.gte."2026-11-04T07:30:00.000Z",completed_at.is.null']]);
  expect(calls.some(([m]) => m === "gte")).toBe(false);
});

test("listAssignments rejects a dueFrom that is not a date, before any query", async () => {
  const r = supabasePlannerRepo(trap);
  await expect(r.listAssignments(U, { dueFrom: "nonsense", includeIncompleteBefore: true })).rejects.toThrow(RangeError);
});
