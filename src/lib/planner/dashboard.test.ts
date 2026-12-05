import { describe, expect, test } from "vitest";
import type { DeckSummary } from "@/lib/study/types";
import { buildDashboard, candidatePrompt } from "./dashboard";
import type { Assignment, PlannerTest } from "./types";

const NOW = new Date("2026-12-04T07:30:00Z"); // Dec 3, 11:30 pm in Los Angeles; Dec 4 in UTC
const LA = "America/Los_Angeles";

const test_ = (o: Partial<PlannerTest> & { id: string }): PlannerTest => ({
  title: "Bio quiz",
  testDate: "2026-12-10",
  courseLabel: null,
  status: "confirmed",
  source: "manual",
  confidence: null,
  ...o,
});
const asg = (o: Partial<Assignment> & { id: string }): Assignment => ({
  title: "Essay",
  dueAt: "2026-12-10T20:00:00Z",
  courseLabel: null,
  completedAt: null,
  source: "manual",
  link: null,
  ...o,
});
const deck = (id: string, dueCount: number): DeckSummary =>
  ({ id, title: `Deck ${id}`, dueCount, cardCount: 10, nextDueAt: null }) as unknown as DeckSummary;

const build = (input: Partial<Parameters<typeof buildDashboard>[0]>) =>
  buildDashboard({ tests: [], assignments: [], decks: [], timeZone: LA, now: NOW, ...input });

describe("buildDashboard", () => {
  test("a confirmed test dated today (local) is under Today at 11:30 pm in Los Angeles", () => {
    const m = build({ tests: [test_({ id: "t1", testDate: "2026-12-03" })] });
    expect(m.today).toBe("2026-12-03");
    expect(m.days).toHaveLength(1);
    expect(m.days[0]).toMatchObject({ date: "2026-12-03", label: "Today" });
    expect(m.days[0].tests.map((t) => t.id)).toEqual(["t1"]);
  });

  test("an assignment due 9 pm local last night is on Today, not overdue", () => {
    const m = build({ assignments: [asg({ id: "a1", dueAt: "2026-12-04T05:00:00Z" })] });
    expect(m.overdue).toEqual([]);
    expect(m.days[0].label).toBe("Today");
    expect(m.days[0].assignments.map((a) => a.id)).toEqual(["a1"]);
  });

  test("an incomplete assignment from Dec 1 is overdue; a completed one appears nowhere", () => {
    const m = build({
      assignments: [
        asg({ id: "late2", dueAt: "2026-12-02T20:00:00Z" }),
        asg({ id: "late1", dueAt: "2026-12-01T20:00:00Z" }),
        asg({ id: "done", dueAt: "2026-12-01T21:00:00Z", completedAt: "2026-12-01T22:00:00Z" }),
      ],
    });
    expect(m.overdue.map((a) => a.id)).toEqual(["late1", "late2"]);
    expect(m.days).toEqual([]);
  });

  test("completed assignments stay on their own (future) day", () => {
    const m = build({ assignments: [asg({ id: "a1", completedAt: "2026-12-04T00:00:00Z" })] });
    expect(m.days[0].assignments.map((a) => a.id)).toEqual(["a1"]);
  });

  test("dismissed tests and past candidates appear nowhere; future candidates are sorted by date", () => {
    const m = build({
      tests: [
        test_({ id: "dis", status: "dismissed" }),
        test_({ id: "pastc", status: "candidate", testDate: "2026-12-01" }),
        test_({ id: "c2", status: "candidate", testDate: "2026-12-12" }),
        test_({ id: "c1", status: "candidate", testDate: "2026-12-08" }),
      ],
    });
    expect(m.candidates.map((t) => t.id)).toEqual(["c1", "c2"]);
    expect(m.days).toEqual([]);
    expect(m.overdue).toEqual([]);
  });

  test("days are ascending, only days with items, tests first then assignments by due time", () => {
    const m = build({
      tests: [test_({ id: "t2", testDate: "2026-12-10" }), test_({ id: "t1", testDate: "2026-12-04" })],
      assignments: [
        asg({ id: "late", dueAt: "2026-12-11T07:00:00Z" }), // 11 pm Dec 10 local
        asg({ id: "early", dueAt: "2026-12-10T18:00:00Z" }), // 10 am Dec 10 local
      ],
    });
    expect(m.days.map((d) => d.date)).toEqual(["2026-12-04", "2026-12-10"]);
    expect(m.days[0].label).toBe("Tomorrow");
    expect(m.days[1].label).toBe("Thursday, Dec 10");
    expect(m.days[1].tests.map((t) => t.id)).toEqual(["t2"]);
    expect(m.days[1].assignments.map((a) => a.id)).toEqual(["early", "late"]);
  });

  test("reviewDecks has only decks with cards due, most due first", () => {
    const m = build({ decks: [deck("a", 0), deck("b", 3), deck("c", 7)] });
    expect(m.reviewDecks.map((d) => d.id)).toEqual(["c", "b"]);
  });

  test("with UTC the Dec 3 test is gone, because today is Dec 4", () => {
    const m = build({ timeZone: "UTC", tests: [test_({ id: "t1", testDate: "2026-12-03" })] });
    expect(m.today).toBe("2026-12-04");
    expect(m.days).toEqual([]);
  });

  test("an invalid zone falls back to UTC", () => {
    expect(build({ timeZone: "Not/AZone" }).today).toBe("2026-12-04");
  });
});

test("an incomplete assignment 60 days past due is overdue; a completed one is not shown", () => {
  const model = buildDashboard({
    tests: [],
    assignments: [
      asg({ id: "old", dueAt: "2026-10-05T20:00:00Z" }),
      asg({ id: "old-done", dueAt: "2026-10-05T20:00:00Z", completedAt: "2026-10-05T21:00:00Z" }),
    ],
    decks: [],
    timeZone: LA,
    now: NOW,
  });
  expect(model.overdue.map((a) => a.id)).toEqual(["old"]);
  expect(model.days).toEqual([]);
});

describe("candidatePrompt", () => {
  const prompt = (testDate: string) => candidatePrompt(test_({ id: "x", testDate }), "2026-12-04");
  test("within 6 days uses the weekday", () => {
    expect(prompt("2026-12-10")).toBe("Looks like you have a Bio quiz Thursday — right?");
  });
  test("today and tomorrow", () => {
    expect(prompt("2026-12-04")).toBe("Looks like you have a Bio quiz today — right?");
    expect(prompt("2026-12-05")).toBe("Looks like you have a Bio quiz tomorrow — right?");
  });
  test("uses an before a vowel letter, case-insensitively, and a otherwise", () => {
    const titled = (title: string) => candidatePrompt(test_({ id: "x", title, testDate: "2026-12-10" }), "2026-12-04");
    expect(titled("Algebra exam")).toBe("Looks like you have an Algebra exam Thursday — right?");
    expect(titled("english quiz")).toContain("have an english quiz");
    expect(titled("Unit test")).toContain("have an Unit test");
    expect(titled("Chem test")).toContain("have a Chem test");
    expect(titled("3rd quiz")).toContain("have a 3rd quiz");
  });
  test("further out uses the month and day", () => {
    expect(prompt("2026-12-11")).toBe("Looks like you have a Bio quiz on Dec 11 — right?");
    expect(prompt("2026-12-17")).toBe("Looks like you have a Bio quiz on Dec 17 — right?");
  });
});
