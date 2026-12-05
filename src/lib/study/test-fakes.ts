import { isUuid } from "@/lib/ids";
import type { Card, CardSchedule, Deck, DeckSummary, ReviewLogEntry, ReviewOutcome, StudyRepo } from "./types";

type FakeTest = { id: string; userId: string };
type FakeDeck = Deck & { userId: string };
type FakeCard = Card & { userId: string };
type FakeLog = ReviewLogEntry & { cardId: string; userId: string };

export type FakeStudyState = { tests: FakeTest[]; decks: FakeDeck[]; cards: FakeCard[]; logs: FakeLog[] };

/** `now` stamps new cards' due time (default: the real clock). */
export type FakeStudySeed = Partial<FakeStudyState> & { now?: () => Date };

function strip<T extends { userId: string }>(row: T): Omit<T, "userId"> {
  const { userId, ...rest } = row;
  void userId;
  return rest;
}

/** In-memory StudyRepo that enforces ownership the way RLS does. Ids are d1, c1, ... */
export function fakeStudyRepo(seed: FakeStudySeed = {}): { repo: StudyRepo; state: FakeStudyState } {
  const state: FakeStudyState = {
    tests: [...(seed.tests ?? [])],
    decks: [...(seed.decks ?? [])],
    cards: [...(seed.cards ?? [])],
    logs: [...(seed.logs ?? [])],
  };
  let seq = 0;
  const nextId = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
  const now = seed.now ?? (() => new Date());
  const ownsTest = (userId: string, testId: string) =>
    isUuid(testId) && state.tests.some((t) => t.id === testId && t.userId === userId);
  const deckOf = (userId: string, id: string) => isUuid(id) ? state.decks.find((d) => d.id === id && d.userId === userId) : undefined;
  const cardOf = (userId: string, id: string) => isUuid(id) ? state.cards.find((c) => c.id === id && c.userId === userId) : undefined;
  const pubDeck = (d: FakeDeck): Deck => strip(d);
  const pubCard = (c: FakeCard): Card => ({ ...strip(c) });

  function summarize(d: FakeDeck, now: Date): DeckSummary {
    const cards = state.cards.filter((c) => c.deckId === d.id);
    const upcoming = cards.map((c) => c.due).filter((due) => new Date(due) > now).sort();
    return {
      ...pubDeck(d),
      cardCount: cards.length,
      dueCount: cards.filter((c) => new Date(c.due) <= now).length,
      nextDueAt: upcoming[0] ?? null,
    };
  }

  const repo: StudyRepo = {
    async listDecks(userId, now) {
      return state.decks.filter((d) => d.userId === userId).map((d) => summarize(d, now));
    },
    async getDeck(userId, deckId, now) {
      const d = deckOf(userId, deckId);
      return d ? summarize(d, now) : null;
    },
    async createDeck(userId, input) {
      if (input.testId && !ownsTest(userId, input.testId)) return null;
      const d: FakeDeck = { id: nextId(), userId, title: input.title, testId: input.testId };
      state.decks.push(d);
      return pubDeck(d);
    },
    async updateDeck(userId, deckId, input) {
      const d = deckOf(userId, deckId);
      if (!d || (input.testId && !ownsTest(userId, input.testId))) return null;
      d.title = input.title;
      d.testId = input.testId;
      return pubDeck(d);
    },
    async deleteDeck(userId, deckId) {
      if (!deckOf(userId, deckId)) return false;
      state.decks = state.decks.filter((d) => d.id !== deckId);
      const gone = new Set(state.cards.filter((c) => c.deckId === deckId).map((c) => c.id));
      state.cards = state.cards.filter((c) => c.deckId !== deckId);
      state.logs = state.logs.filter((l) => !gone.has(l.cardId));
      return true;
    },
    async listCards(userId, deckId) {
      if (!isUuid(deckId)) return [];
      return state.cards.filter((c) => c.userId === userId && c.deckId === deckId).map(pubCard);
    },
    async addCard(userId, deckId, input) {
      if (!deckOf(userId, deckId)) return null;
      const c: FakeCard = {
        id: nextId(),
        userId,
        deckId,
        front: input.front,
        back: input.back,
        due: now().toISOString(),
        stability: 0,
        difficulty: 0,
        scheduledDays: 0,
        learningSteps: 0,
        reps: 0,
        lapses: 0,
        state: 0,
        lastReview: null,
      };
      state.cards.push(c);
      return pubCard(c);
    },
    async updateCard(userId, cardId, input) {
      const c = cardOf(userId, cardId);
      if (!c) return null;
      c.front = input.front;
      c.back = input.back;
      return pubCard(c);
    },
    async deleteCard(userId, cardId) {
      if (!cardOf(userId, cardId)) return false;
      state.cards = state.cards.filter((c) => c.id !== cardId);
      state.logs = state.logs.filter((l) => l.cardId !== cardId);
      return true;
    },
    async getCard(userId, cardId) {
      const c = cardOf(userId, cardId);
      return c ? pubCard(c) : null;
    },
    async dueCards(userId, deckId, at, limit) {
      if (!isUuid(deckId)) return [];
      return state.cards
        .filter((c) => c.userId === userId && c.deckId === deckId && new Date(c.due) <= at)
        .sort((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id))
        .slice(0, limit)
        .map(pubCard);
    },
    async recordReview(userId, cardId, expectedReps, next: CardSchedule, log: ReviewLogEntry): Promise<ReviewOutcome> {
      // No await between the check and the write: this is the fake's equivalent of the atomic SQL guard.
      const c = cardOf(userId, cardId);
      if (!c) return "not_found";
      if (c.reps !== expectedReps) return "stale";
      Object.assign(c, next);
      state.logs.push({ ...log, cardId, userId });
      return "recorded";
    },
  };
  return { repo, state };
}
