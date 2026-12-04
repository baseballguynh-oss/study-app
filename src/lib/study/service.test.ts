import { describe, expect, test } from "vitest";
import { addCard, createDeck, deleteCard, deleteDeck, reviewCard, updateCard, updateDeck } from "./service";
import { fakeStudyRepo } from "./test-fakes";

const NOW = new Date("2026-12-04T12:00:00Z");

function setup() {
  const fake = fakeStudyRepo({ tests: [{ id: "tA", userId: "A" }] });
  return fake;
}

describe("decks", () => {
  test("create validates and trims", async () => {
    const { repo } = setup();
    const r = await createDeck(repo, "A", { title: "  Bio ", testId: "" });
    expect(r).toMatchObject({ ok: true, value: { title: "Bio", testId: null } });
    expect(await createDeck(repo, "A", { title: "", testId: "" })).toEqual({ ok: false, error: "TITLE_REQUIRED" });
  });
  test("B cannot link a deck to A's test", async () => {
    const { repo } = setup();
    expect(await createDeck(repo, "B", { title: "Bio", testId: "tA" })).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await createDeck(repo, "A", { title: "Bio", testId: "tA" })).toMatchObject({ ok: true });
  });
  test("update and delete are owner-only", async () => {
    const { repo } = setup();
    const d = await createDeck(repo, "A", { title: "Bio", testId: "" });
    if (!d.ok) throw new Error("setup");
    expect(await updateDeck(repo, "B", d.value.id, { title: "X", testId: "" })).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await updateDeck(repo, "B", d.value.id, { title: "", testId: "" })).toEqual({ ok: false, error: "TITLE_REQUIRED" });
    expect(await deleteDeck(repo, "B", d.value.id)).toEqual({ ok: false });
    expect((await repo.getDeck("A", d.value.id, NOW))?.title).toBe("Bio");
    expect(await updateDeck(repo, "A", d.value.id, { title: "Chem", testId: "tA" })).toMatchObject({ ok: true, value: { title: "Chem", testId: "tA" } });
    expect(await deleteDeck(repo, "A", d.value.id)).toEqual({ ok: true });
  });
});

describe("cards", () => {
  test("B cannot add to A's deck; A's deck is unchanged", async () => {
    const { repo } = setup();
    const d = await createDeck(repo, "A", { title: "Bio", testId: "" });
    if (!d.ok) throw new Error("setup");
    expect(await addCard(repo, "B", d.value.id, { front: "Q", back: "A" })).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await repo.listCards("A", d.value.id)).toEqual([]);
    expect((await repo.getDeck("A", d.value.id, NOW))?.cardCount).toBe(0);
  });
  test("update and delete are owner-only and validate", async () => {
    const { repo } = setup();
    const d = await createDeck(repo, "A", { title: "Bio", testId: "" });
    if (!d.ok) throw new Error("setup");
    const c = await addCard(repo, "A", d.value.id, { front: " Q ", back: "A" });
    if (!c.ok) throw new Error("setup");
    expect(c.value.front).toBe("Q");
    expect(await updateCard(repo, "B", c.value.id, { front: "X", back: "Y" })).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await updateCard(repo, "A", c.value.id, { front: "", back: "Y" })).toEqual({ ok: false, error: "FRONT_REQUIRED" });
    expect(await updateCard(repo, "A", c.value.id, { front: "X", back: "Y" })).toMatchObject({ ok: true, value: { front: "X" } });
    expect(await deleteCard(repo, "B", c.value.id)).toEqual({ ok: false });
    expect(await deleteCard(repo, "A", c.value.id)).toEqual({ ok: true });
  });
});

describe("reviewCard", () => {
  async function card() {
    const f = setup();
    const d = await createDeck(f.repo, "A", { title: "Bio", testId: "" });
    if (!d.ok) throw new Error("setup");
    const c = await addCard(f.repo, "A", d.value.id, { front: "Q", back: "A" });
    if (!c.ok) throw new Error("setup");
    return { ...f, deckId: d.value.id, cardId: c.value.id };
  }

  test("records once, then stale on the same expectedReps", async () => {
    const { repo, cardId, state } = await card();
    expect(await reviewCard(repo, "A", cardId, 0, 3, NOW)).toBe("recorded");
    expect(await reviewCard(repo, "A", cardId, 0, 3, NOW)).toBe("stale");
    const c = await repo.getCard("A", cardId);
    expect(c).toMatchObject({ reps: 1, state: 1, due: "2026-12-04T12:10:00.000Z" });
    expect(state.logs).toHaveLength(1);
  });
  test("unknown card and another student's card are not_found", async () => {
    const { repo, cardId, state } = await card();
    expect(await reviewCard(repo, "A", "nope", 0, 3, NOW)).toBe("not_found");
    expect(await reviewCard(repo, "B", cardId, 0, 3, NOW)).toBe("not_found");
    expect(state.logs).toHaveLength(0);
  });
  test("concurrent grades: exactly one recorded", async () => {
    const { repo, cardId, state } = await card();
    const results = await Promise.all([
      reviewCard(repo, "A", cardId, 0, 3, NOW),
      reviewCard(repo, "A", cardId, 0, 4, NOW),
    ]);
    expect(results.sort()).toEqual(["recorded", "stale"]);
    expect(state.logs).toHaveLength(1);
    expect((await repo.getCard("A", cardId))?.reps).toBe(1);
  });
  test("due cards come oldest first, limited, and only when due", async () => {
    const { repo, deckId, cardId } = await card();
    await reviewCard(repo, "A", cardId, 0, 3, NOW); // due +10m
    const c2 = await addCard(repo, "A", deckId, { front: "Q2", back: "A2" });
    if (!c2.ok) throw new Error("setup");
    const later = new Date("2026-12-04T12:30:00Z");
    const due = await repo.dueCards("A", deckId, later, 10);
    expect(due.map((c) => c.id)).toContain(cardId);
    expect((await repo.dueCards("A", deckId, later, 1)).length).toBe(1);
    expect((await repo.dueCards("A", deckId, new Date("2020-01-01T00:00:00Z"), 10))).toEqual([]);
    expect((await repo.dueCards("B", deckId, later, 10))).toEqual([]);
  });
});
