import { describe, expect, test } from "vitest";
import { gradeCard } from "./scheduler";
import type { CardSchedule, Grade } from "./types";

const NOW = new Date("2026-12-04T12:00:00Z");
const fresh = (): CardSchedule => ({
  due: NOW.toISOString(),
  stability: 0,
  difficulty: 0,
  scheduledDays: 0,
  learningSteps: 0,
  reps: 0,
  lapses: 0,
  state: 0,
  lastReview: null,
});

describe("gradeCard on a new card", () => {
  const cases: [Grade, string, number][] = [
    [1, "2026-12-04T12:01:00.000Z", 1],
    [2, "2026-12-04T12:05:30.000Z", 1],
    [3, "2026-12-04T12:10:00.000Z", 1],
    [4, "2026-12-12T12:00:00.000Z", 2],
  ];
  test.each(cases)("grade %i", (grade, due, state) => {
    const { next, log } = gradeCard(fresh(), grade, NOW);
    expect(next.due).toBe(due);
    expect(next.state).toBe(state);
    expect(next.reps).toBe(1);
    expect(next.lastReview).toBe(NOW.toISOString());
    expect(log.rating).toBe(grade);
    expect(log.state).toBe(0);
    expect(log.reviewedAt).toBe(NOW.toISOString());
    expect(log.due).toBe(NOW.toISOString());
  });
});

test("Good again at the new due date reaches Review with a later due", () => {
  const first = gradeCard(fresh(), 3, NOW).next;
  const second = gradeCard(first, 3, new Date(first.due)).next;
  expect(second.state).toBe(2);
  expect(second.reps).toBe(2);
  expect(new Date(second.due).getTime()).toBeGreaterThan(new Date(first.due).getTime());
});
