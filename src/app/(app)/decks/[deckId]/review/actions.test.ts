import { beforeEach, expect, test, vi } from "vitest";

const order: string[] = [];
const requireStudent = vi.fn(async () => {
  order.push("requireStudent");
  return "user-1";
});
const reviewCard = vi.fn(async (...args: unknown[]) => {
  void args;
  order.push("reviewCard");
  return "recorded" as const;
});

vi.mock("@/lib/auth/page-access", () => ({ requireStudent: () => requireStudent() }));
vi.mock("@/lib/study/service", () => ({ reviewCard: (...a: unknown[]) => reviewCard(...a) }));
vi.mock("@/lib/study/server", () => ({ getStudyRepo: async () => ({ fake: "repo" }) }));

import { gradeCardAction } from "./actions";

const call = (input: unknown) => gradeCardAction(input as Parameters<typeof gradeCardAction>[0]);

beforeEach(() => {
  order.length = 0;
  requireStudent.mockClear();
  reviewCard.mockClear();
});

test.each([
  ["grade 0", { cardId: "c1", expectedReps: 0, grade: 0 }],
  ["grade 5", { cardId: "c1", expectedReps: 0, grade: 5 }],
  ["grade 2.5", { cardId: "c1", expectedReps: 0, grade: 2.5 }],
  ['grade "3"', { cardId: "c1", expectedReps: 0, grade: "3" }],
  ["expectedReps -1", { cardId: "c1", expectedReps: -1, grade: 3 }],
  ["expectedReps 1.5", { cardId: "c1", expectedReps: 1.5, grade: 3 }],
  ["expectedReps NaN", { cardId: "c1", expectedReps: Number.NaN, grade: 3 }],
  ["expectedReps Infinity", { cardId: "c1", expectedReps: Number.POSITIVE_INFINITY, grade: 3 }],
  ["non-string cardId", { cardId: 7, expectedReps: 0, grade: 3 }],
  ["null input", null],
])("invalid input (%s) returns not_found without reviewing", async (_name, input) => {
  expect(await call(input)).toBe("not_found");
  expect(reviewCard).not.toHaveBeenCalled();
});

test("a valid call authenticates first, then reviews with the verified user id and a Date", async () => {
  const outcome = await call({ cardId: "c1", expectedReps: 2, grade: 4 });
  expect(outcome).toBe("recorded");
  expect(order).toEqual(["requireStudent", "reviewCard"]);
  const args = reviewCard.mock.calls[0];
  expect(args[1]).toBe("user-1");
  expect(args[2]).toBe("c1");
  expect(args[3]).toBe(2);
  expect(args[4]).toBe(4);
  expect(args[5]).toBeInstanceOf(Date);
});

test("requireStudent runs even when the input is invalid", async () => {
  await call({ cardId: "c1", expectedReps: 0, grade: 9 });
  expect(requireStudent).toHaveBeenCalledTimes(1);
});

test("an unexpected failure rejects with a generic error and logs only the tag, action name and code", async () => {
  const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
  reviewCard.mockRejectedValueOnce(Object.assign(new Error("secret card text user-1"), { code: "XX000" }));
  const err = await call({ cardId: "c1", expectedReps: 0, grade: 3 }).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  expect((err as Error).message).toBe("grade failed");
  expect((err as Error).message).not.toMatch(/secret|user-1|XX000/);
  expect(errorLog.mock.calls).toEqual([["[study-action]", "gradeCard", "XX000"]]);
  errorLog.mockRestore();
});
