import { getStudentTimeZone } from "@/lib/profile/student-time-zone";
import { getPlannerRepo } from "@/lib/planner/server";
import { localDateOf } from "@/lib/time/local";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { TestOption } from "./deck-forms";

/**
 * The tests a deck can be linked to: the student's upcoming confirmed tests (today counts, in their time zone).
 * `linkedTestId` is the deck's current test; it is included even if it is past or dismissed, so saving the
 * settings never silently unlinks it.
 */
export async function loadTestOptions(userId: string, linkedTestId: string | null = null): Promise<TestOption[]> {
  const [repo, timeZone] = await Promise.all([
    getPlannerRepo(),
    createSupabaseServerClient().then((supabase) => getStudentTimeZone(supabase, userId)),
  ]);
  const today = localDateOf(new Date(), timeZone);
  const upcoming = await repo.listTests(userId, { fromDate: today, statuses: ["confirmed"] });
  const tests = [...upcoming];
  if (linkedTestId && !tests.some((t) => t.id === linkedTestId)) {
    const linked = await repo.getTest(userId, linkedTestId);
    if (linked) tests.unshift(linked);
  }
  return tests.map((t) => ({ id: t.id, title: `${t.title} (${friendlyDate(t.testDate, today)})` }));
}

/** "Dec 10", or "Dec 10, 2027" when the year is not the student's current one. Read from the string, in UTC, so no zone shifts it. */
function friendlyDate(date: string, today: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const sameYear = date.slice(0, 4) === today.slice(0, 4);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}
