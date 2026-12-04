import { validateCard, validateDeck, type CardError, type DeckError } from "./inputs";
import { gradeCard } from "./scheduler";
import type { Card, Deck, Grade, ReviewOutcome, StudyRepo } from "./types";

export type ServiceResult<T, E extends string> = { ok: true; value: T } | { ok: false; error: E };

export async function createDeck(
  repo: StudyRepo,
  userId: string,
  raw: { title: string; testId: string | null },
): Promise<ServiceResult<Deck, DeckError | "NOT_FOUND">> {
  const v = validateDeck(raw);
  if (!v.ok) return v;
  const deck = await repo.createDeck(userId, v.value);
  return deck ? { ok: true, value: deck } : { ok: false, error: "NOT_FOUND" };
}

export async function updateDeck(
  repo: StudyRepo,
  userId: string,
  deckId: string,
  raw: { title: string; testId: string | null },
): Promise<ServiceResult<Deck, DeckError | "NOT_FOUND">> {
  const v = validateDeck(raw);
  if (!v.ok) return v;
  const deck = await repo.updateDeck(userId, deckId, v.value);
  return deck ? { ok: true, value: deck } : { ok: false, error: "NOT_FOUND" };
}

export async function deleteDeck(repo: StudyRepo, userId: string, deckId: string): Promise<ServiceResult<true, "NOT_FOUND">> {
  return (await repo.deleteDeck(userId, deckId)) ? { ok: true, value: true } : { ok: false, error: "NOT_FOUND" };
}

export async function addCard(
  repo: StudyRepo,
  userId: string,
  deckId: string,
  raw: { front: string; back: string },
): Promise<ServiceResult<Card, CardError | "NOT_FOUND">> {
  const v = validateCard(raw);
  if (!v.ok) return v;
  const card = await repo.addCard(userId, deckId, v.value);
  return card ? { ok: true, value: card } : { ok: false, error: "NOT_FOUND" };
}

export async function updateCard(
  repo: StudyRepo,
  userId: string,
  cardId: string,
  raw: { front: string; back: string },
): Promise<ServiceResult<Card, CardError | "NOT_FOUND">> {
  const v = validateCard(raw);
  if (!v.ok) return v;
  const card = await repo.updateCard(userId, cardId, v.value);
  return card ? { ok: true, value: card } : { ok: false, error: "NOT_FOUND" };
}

export async function deleteCard(repo: StudyRepo, userId: string, cardId: string): Promise<ServiceResult<true, "NOT_FOUND">> {
  return (await repo.deleteCard(userId, cardId)) ? { ok: true, value: true } : { ok: false, error: "NOT_FOUND" };
}

/**
 * Grade a card. expectedReps is the rep count the student saw; if the card has moved on (double click,
 * second tab) the outcome is "stale" and nothing is written. The repo's recordReview is the atomic guard.
 */
export async function reviewCard(
  repo: StudyRepo,
  userId: string,
  cardId: string,
  expectedReps: number,
  grade: Grade,
  now: Date,
): Promise<ReviewOutcome> {
  const card = await repo.getCard(userId, cardId);
  if (!card) return "not_found";
  if (card.reps !== expectedReps) return "stale";
  const { next, log } = gradeCard(card, grade, now);
  return repo.recordReview(userId, cardId, expectedReps, next, log);
}
