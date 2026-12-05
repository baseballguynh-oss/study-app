export type Grade = 1 | 2 | 3 | 4; // Again, Hard, Good, Easy
export type CardState = 0 | 1 | 2 | 3; // New, Learning, Review, Relearning

export type CardSchedule = {
  due: string;
  stability: number;
  difficulty: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  state: CardState;
  lastReview: string | null;
};

export type Card = CardSchedule & { id: string; deckId: string; front: string; back: string };
export type Deck = { id: string; title: string; testId: string | null };
export type DeckSummary = Deck & { cardCount: number; dueCount: number; nextDueAt: string | null };

export type ReviewLogEntry = {
  rating: Grade;
  state: CardState;
  due: string;
  stability: number;
  difficulty: number;
  scheduledDays: number;
  learningSteps: number;
  reviewedAt: string;
};

export type ReviewOutcome = "recorded" | "stale" | "not_found";

export interface StudyRepo {
  listDecks(userId: string, now: Date): Promise<DeckSummary[]>;
  getDeck(userId: string, deckId: string, now: Date): Promise<DeckSummary | null>;
  /** null: the test is not owned by the user. */
  createDeck(userId: string, input: { title: string; testId: string | null }): Promise<Deck | null>;
  updateDeck(userId: string, deckId: string, input: { title: string; testId: string | null }): Promise<Deck | null>;
  deleteDeck(userId: string, deckId: string): Promise<boolean>;
  listCards(userId: string, deckId: string): Promise<Card[]>;
  addCard(userId: string, deckId: string, input: { front: string; back: string }): Promise<Card | null>;
  updateCard(userId: string, cardId: string, input: { front: string; back: string }): Promise<Card | null>;
  deleteCard(userId: string, cardId: string): Promise<boolean>;
  getCard(userId: string, cardId: string): Promise<Card | null>;
  /** Cards with due <= now, oldest first. */
  dueCards(userId: string, deckId: string, now: Date, limit: number): Promise<Card[]>;
  recordReview(
    userId: string,
    cardId: string,
    expectedReps: number,
    next: CardSchedule,
    log: ReviewLogEntry,
  ): Promise<ReviewOutcome>;
}
