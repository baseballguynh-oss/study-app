import { beforeEach, expect, test, vi } from "vitest";

const service = {
  createDeck: vi.fn(),
  updateDeck: vi.fn(),
  deleteDeck: vi.fn(),
  addCard: vi.fn(),
  updateCard: vi.fn(),
  deleteCard: vi.fn(),
};
vi.mock("@/lib/auth/page-access", () => ({ requireStudent: async () => "user-secret-id" }));
vi.mock("@/lib/study/service", () => ({
  createDeck: (...a: unknown[]) => service.createDeck(...a),
  updateDeck: (...a: unknown[]) => service.updateDeck(...a),
  deleteDeck: (...a: unknown[]) => service.deleteDeck(...a),
  addCard: (...a: unknown[]) => service.addCard(...a),
  updateCard: (...a: unknown[]) => service.updateCard(...a),
  deleteCard: (...a: unknown[]) => service.deleteCard(...a),
}));
vi.mock("@/lib/study/server", () => ({ getStudyRepo: async () => ({}) }));
const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

import { isRedirectError } from "next/dist/client/components/redirect-error";
import {
  addCardAction,
  createDeckAction,
  deleteCardAction,
  deleteDeckAction,
  updateCardAction,
  updateDeckAction,
} from "./actions";

const form = (fields: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const GENERIC = "Something went wrong. Please try again.";
const actions = [
  ["createDeckAction", createDeckAction, "createDeck"],
  ["updateDeckAction", updateDeckAction, "updateDeck"],
  ["deleteDeckAction", deleteDeckAction, "deleteDeck"],
  ["addCardAction", addCardAction, "addCard"],
  ["updateCardAction", updateCardAction, "updateCard"],
  ["deleteCardAction", deleteCardAction, "deleteCard"],
] as const;

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  for (const fn of Object.values(service)) fn.mockReset();
  revalidatePath.mockReset();
  errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
});

test.each(actions)("%s returns a generic error and logs only the code when the service throws", async (_n, action, svc) => {
  service[svc].mockRejectedValue(Object.assign(new Error("secret card text"), { code: "XX000" }));
  const state = await action({ error: null }, form({ title: "Secret title", front: "Secret front" }));
  expect(state).toEqual({ error: GENERIC });
  expect(errorLog.mock.calls).toEqual([["[decks-action]", _n.replace("Action", ""), "XX000"]]);
});

test("an error without a string code logs unknown and never its message", async () => {
  service.addCard.mockRejectedValue(new Error("secret card text"));
  await addCardAction({ error: null }, form());
  expect(errorLog.mock.calls).toEqual([["[decks-action]", "addCard", "unknown"]]);
  expect(JSON.stringify(errorLog.mock.calls)).not.toContain("secret card text");
});

test("a redirect after a successful create propagates and is not logged", async () => {
  service.createDeck.mockResolvedValue({ ok: true, value: { id: "d1" } });
  const err = await createDeckAction({ error: null }, form({ title: "Bio" })).catch((e: unknown) => e);
  expect(isRedirectError(err)).toBe(true);
  expect(errorLog).not.toHaveBeenCalled();
});

test("a redirect after a successful deck delete propagates", async () => {
  service.deleteDeck.mockResolvedValue({ ok: true });
  const err = await deleteDeckAction({ error: null }, form({ deckId: "d1" })).catch((e: unknown) => e);
  expect(isRedirectError(err)).toBe(true);
});

test("a redirect thrown inside the guarded call is rethrown, not swallowed", async () => {
  const { redirect } = await import("next/navigation");
  service.createDeck.mockImplementation(async () => redirect("/login"));
  const err = await createDeckAction({ error: null }, form({ title: "Bio" })).catch((e: unknown) => e);
  expect(isRedirectError(err)).toBe(true);
  expect(errorLog).not.toHaveBeenCalled();
});

test.each([
  ["deleteDeckAction", deleteDeckAction, "deleteDeck"],
  ["deleteCardAction", deleteCardAction, "deleteCard"],
] as const)("%s reports the service's error", async (_n, action, svc) => {
  service[svc].mockResolvedValue({ ok: false, error: "NOT_FOUND" });
  expect(await action({ error: null }, form({ deckId: "d1", cardId: "c1" }))).toEqual({
    error: "That item no longer exists.",
  });
});

test("validation errors still map to their messages", async () => {
  service.addCard.mockResolvedValue({ ok: false, error: "FRONT_REQUIRED" });
  expect(await addCardAction({ error: null }, form())).toEqual({ error: "The front of the card can't be empty." });
});

test.each(actions.filter(([n]) => n !== "createDeckAction" && n !== "deleteDeckAction"))(
  "%s revalidates the decks tree and the dashboard on success",
  async (_n, action, svc) => {
    service[svc].mockResolvedValue({ ok: true, value: {} });
    expect(await action({ error: null }, form())).toEqual({ error: null });
    expect(revalidatePath.mock.calls).toEqual([["/decks", "layout"], ["/dashboard"]]);
  },
);

test.each([
  ["createDeckAction", createDeckAction, "createDeck", { ok: true, value: { id: "d1" } }],
  ["deleteDeckAction", deleteDeckAction, "deleteDeck", { ok: true }],
] as const)("%s revalidates the decks tree and the dashboard before it redirects", async (_n, action, svc, result) => {
  service[svc].mockResolvedValue(result);
  await action({ error: null }, form({ title: "Bio" })).catch(() => {});
  expect(revalidatePath.mock.calls).toEqual([["/decks", "layout"], ["/dashboard"]]);
});

test("a failed deck action revalidates nothing", async () => {
  service.addCard.mockResolvedValue({ ok: false, error: "FRONT_REQUIRED" });
  await addCardAction({ error: null }, form());
  expect(revalidatePath).not.toHaveBeenCalled();
});
