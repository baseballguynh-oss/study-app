import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test } from "vitest";
import { supabaseStudyRepo } from "./supabase-repo";
import type { CardSchedule, ReviewLogEntry } from "./types";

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

const trapRpc = (): never => {
  throw new Error("unexpected rpc() call");
};
const repo = supabaseStudyRepo(trap, trapRpc);
const U = "00000000-0000-4000-8000-000000000001";
const schedule = {} as CardSchedule;
const log = {} as ReviewLogEntry;

test("regression: a non-uuid id reads as not found without querying", async () => {
  expect(await repo.getDeck(U, "nope", new Date())).toBeNull();
  expect(await repo.updateCard(U, "nope", { front: "a", back: "b" })).toBeNull();
  expect(await repo.getCard(U, "nope")).toBeNull();
  expect(await repo.deleteDeck(U, "nope")).toBe(false);
  expect(await repo.deleteCard(U, "nope")).toBe(false);
  expect(await repo.listCards(U, "nope")).toEqual([]);
  expect(await repo.dueCards(U, "nope", new Date(), 10)).toEqual([]);
  expect(await repo.addCard(U, "nope", { front: "a", back: "b" })).toBeNull();
  expect(await repo.updateDeck(U, "nope", { title: "t", testId: null })).toBeNull();
  expect(await repo.createDeck(U, { title: "t", testId: "nope" })).toBeNull();
  expect(await repo.recordReview(U, "nope", 0, schedule, log)).toBe("not_found");
});

test("an unexpected database error is thrown with its Postgres code attached", async () => {
  const err = await supabaseStudyRepo(trap, async () => ({ data: null, error: { message: "boom", code: "XX000" } }))
    .recordReview(U, U, 0, schedule, log)
    .catch((e: unknown) => e);
  expect((err as { code?: string }).code).toBe("XX000");
});
