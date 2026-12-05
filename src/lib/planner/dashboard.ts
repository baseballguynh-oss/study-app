import type { DeckSummary } from "@/lib/study/types";
import { addDays, dayLabel, localDateOf, resolveTimeZone } from "@/lib/time/local";
import type { Assignment, PlannerTest } from "./types";

export type DashboardModel = {
  today: string;
  candidates: PlannerTest[]; // status candidate, testDate >= today, by date
  overdue: Assignment[]; // not completed, local due date < today, oldest first
  days: { date: string; label: string; tests: PlannerTest[]; assignments: Assignment[] }[]; // today onward, only days with items
  reviewDecks: DeckSummary[]; // dueCount > 0, most due first
};

const byDueAt = (a: Assignment, b: Assignment) => Date.parse(a.dueAt) - Date.parse(b.dueAt);

export function buildDashboard(input: {
  tests: PlannerTest[];
  assignments: Assignment[];
  decks: DeckSummary[];
  timeZone: string;
  now: Date;
}): DashboardModel {
  const timeZone = resolveTimeZone(input.timeZone);
  const today = localDateOf(input.now, timeZone);

  const candidates = input.tests
    .filter((t) => t.status === "candidate" && t.testDate >= today)
    .sort((a, b) => a.testDate.localeCompare(b.testDate));

  const overdue: Assignment[] = [];
  const dayMap = new Map<string, { tests: PlannerTest[]; assignments: Assignment[] }>();
  const day = (date: string) => {
    let d = dayMap.get(date);
    if (!d) dayMap.set(date, (d = { tests: [], assignments: [] }));
    return d;
  };

  for (const t of input.tests) {
    if (t.status === "confirmed" && t.testDate >= today) day(t.testDate).tests.push(t);
  }
  for (const a of [...input.assignments].sort(byDueAt)) {
    const due = localDateOf(new Date(a.dueAt), timeZone);
    if (due < today) {
      if (a.completedAt === null) overdue.push(a);
    } else {
      day(due).assignments.push(a);
    }
  }

  const days = [...dayMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, d]) => ({ date, label: dayLabel(date, today), ...d }));

  const reviewDecks = input.decks.filter((d) => d.dueCount > 0).sort((a, b) => b.dueCount - a.dueCount);

  return { today, candidates, overdue, days, reviewDecks };
}

/** "Looks like you have a Bio quiz Thursday — right?" Within 6 days: today, tomorrow or the weekday; else "on Dec 17". */
export function candidatePrompt(test: PlannerTest, today: string): string {
  let when: string;
  if (test.testDate === today) when = "today";
  else if (test.testDate === addDays(today, 1)) when = "tomorrow";
  else {
    const [y, m, d] = test.testDate.split("-").map(Number);
    const at = new Date(Date.UTC(y, m - 1, d, 12));
    const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...o, timeZone: "UTC" }).format(at);
    when =
      test.testDate > today && test.testDate <= addDays(today, 6)
        ? fmt({ weekday: "long" })
        : `on ${fmt({ month: "short", day: "numeric" })}`;
  }
  const article = /^[aeiou]/i.test(test.title) ? "an" : "a";
  return `Looks like you have ${article} ${test.title} ${when} — right?`;
}
