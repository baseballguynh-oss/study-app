import { describe, expect, test } from "vitest";
import { addCard, createDeck, deleteCard, deleteDeck, reviewCard, updateCard, updateDeck } from "./service";
import { fakeStudyRepo } from "./test-fakes";

const NOW = new Date("2026-12-04T12:00:00Z");
const TEST_A = "aaaaaaaa-0000-4000-8000-000000000001";
let clock = NOW;

function setup() {
  const fake = fakeStudyRepo({ tests: [{ id: TEST_A, userId: "A" }], now: () => clock });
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
    expect(await createDeck(repo, "B", { title: "Bio", testId: TEST_A })).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await createDeck(repo, "A", { title: "Bio", testId: TEST_A })).toMatchObject({ ok: true });
  });
  test("update and delete are owner-only", async () => {
    const { repo } = setup();
    const d = await createDeck(repo, "A", { title: "Bio", testId: "" });
    if (!d.ok) throw new Error("setup");
    expect(await updateDeck(repo, "B", d.value.id, { title: "X", testId: "" })).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await updateDeck(repo, "B", d.value.id, { title: "", testId: "" })).toEqual({ ok: false, error: "TITLE_REQUIRED" });
    expect(await deleteDeck(repo, "B", d.value.id)).toEqual({ ok: false, error: "NOT_FOUND" });
    expect((await repo.getDeck("A", d.value.id, NOW))?.title).toBe("Bio");
    expect(await updateDeck(repo, "A", d.value.id, { title: "Chem", testId: TEST_A })).toMatchObject({ ok: true, value: { title: "Chem", testId: TEST_A } });
    expect(await deleteDeck(repo, "A", d.value.id)).toEqual({ ok: true, value: true });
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
    expect(await deleteCard(repo, "B", c.value.id)).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await deleteCard(repo, "A", c.value.id)).toEqual({ ok: true, value: true });
  });
});

describe("forged ids", () => {
  test("a non-uuid id reads as not found, never throws", async () => {
    const { repo } = setup();
    expect(await createDeck(repo, "A", { title: "Bio", testId: "x" })).toEqual({ ok: false, error: "NOT_FOUND" });
    const d = await createDeck(repo, "A", { title: "Bio", testId: "" });
    if (!d.ok) throw new Error("setup");
    expect(await repo.getDeck("A", "nope", NOW)).toBeNull();
    expect(await updateDeck(repo, "A", "nope", { title: "X", testId: "" })).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await updateDeck(repo, "A", d.value.id, { title: "X", testId: "nope" })).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await addCard(repo, "A", "nope", { front: "Q", back: "A" })).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await updateCard(repo, "A", "nope", { front: "Q", back: "A" })).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await deleteCard(repo, "A", "nope")).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await deleteDeck(repo, "A", "nope")).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await repo.getCard("A", "nope")).toBeNull();
    expect(await repo.listCards("A", "nope")).toEqual([]);
    expect(await repo.dueCards("A", "nope", NOW, 5)).toEqual([]);
    expect(await reviewCard(repo, "A", "nope", 0, 3, NOW)).toBe("not_found");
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
    clock = new Date("2026-12-04T09:00:00Z");
    const { repo, deckId, cardId: first } = await card(); // created 09:00
    clock = new Date("2026-12-04T08:00:00Z");
    const second = await addCard(repo, "A", deckId, { front: "Q2", back: "A2" }); // created 08:00
    if (!second.ok) throw new Error("setup");
    clock = NOW;
    const due = await repo.dueCards("A", deckId, NOW, 10);
    expect(due.map((c) => c.id)).toEqual([second.value.id, first]);
    expect((await repo.dueCards("A", deckId, NOW, 1)).map((c) => c.id)).toEqual([second.value.id]);
    expect(await repo.dueCards("A", deckId, new Date("2026-12-04T08:30:00Z"), 10)).toHaveLength(1);
    expect(await repo.dueCards("B", deckId, NOW, 10)).toEqual([]);
    await reviewCard(repo, "A", first, 0, 3, NOW); // pushed to 12:10
    expect((await repo.dueCards("A", deckId, NOW, 10)).map((c) => c.id)).toEqual([second.value.id]);
  });
  test("equal due times fall back to id order", async () => {
    clock = NOW;
    const { repo, deckId, cardId } = await card();
    const other = await addCard(repo, "A", deckId, { front: "Q2", back: "A2" });
    if (!other.ok) throw new Error("setup");
    expect((await repo.dueCards("A", deckId, NOW, 10)).map((c) => c.id)).toEqual([cardId, other.value.id].sort());
  });
});
