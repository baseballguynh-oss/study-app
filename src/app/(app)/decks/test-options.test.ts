import { beforeEach, expect, test, vi } from "vitest";
import { fakePlannerRepo } from "@/lib/planner/test-fakes";

const U = "00000000-0000-4000-8000-0000000000a1";
const row = (id: string, over = {}) => ({
  id: `00000000-0000-4000-8000-00000000000${id}`,
  userId: U,
  title: `Test ${id}`,
  testDate: "2026-12-10",
  courseLabel: null,
  status: "confirmed" as const,
  source: "manual" as const,
  confidence: null,
  ...over,
});

let repo: ReturnType<typeof fakePlannerRepo>["repo"];
vi.mock("@/lib/planner/server", () => ({ getPlannerRepo: async () => repo }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({}) }));
vi.mock("@/lib/profile/student-time-zone", () => ({ getStudentTimeZone: async () => "America/Los_Angeles" }));

import { loadTestOptions } from "./test-options";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-04T07:30:00Z")); // Dec 3 in Los Angeles
});

test("lists upcoming confirmed tests only, counting today in the student's zone", async () => {
  repo = fakePlannerRepo({
    tests: [
      row("1", { testDate: "2026-12-03" }),
      row("2", { testDate: "2026-12-02" }), // past
      row("3", { status: "dismissed" }),
      row("4", { status: "candidate", source: "detected" }),
      row("5", { userId: "someone-else" }),
    ],
  }).repo;
  expect(await loadTestOptions(U)).toEqual([{ id: row("1").id, title: "Test 1 (Dec 3)" }]);
});

test("labels use US dates, with the year only when it is not the student's current year", async () => {
  repo = fakePlannerRepo({
    tests: [row("1", { testDate: "2026-12-10" }), row("2", { testDate: "2027-01-05" }), row("3", { testDate: "2026-12-31" })],
  }).repo;
  expect((await loadTestOptions(U)).map((o) => o.title)).toEqual([
    "Test 1 (Dec 10)",
    "Test 3 (Dec 31)",
    "Test 2 (Jan 5, 2027)",
  ]);
});

test("a deck's current test stays in the list even when it is past or dismissed", async () => {
  repo = fakePlannerRepo({
    tests: [row("1"), row("2", { testDate: "2026-11-01" }), row("3", { status: "dismissed" })],
  }).repo;
  const ids = (await loadTestOptions(U, row("2").id)).map((o) => o.id);
  expect(ids).toEqual([row("2").id, row("1").id]);
  expect((await loadTestOptions(U, row("3").id)).map((o) => o.id)).toContain(row("3").id);
  expect((await loadTestOptions(U, row("1").id)).map((o) => o.id)).toEqual([row("1").id]);
});
