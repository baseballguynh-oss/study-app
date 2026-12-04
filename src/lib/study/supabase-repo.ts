import { isUuid } from "./ids";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Card, CardState, Deck, DeckSummary, ReviewOutcome, StudyRepo } from "./types";

type CardRow = {
  id: string;
  deck_id: string;
  front: string;
  back: string;
  due: string;
  stability: number;
  difficulty: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: number;
  last_review: string | null;
};
type DeckRow = { id: string; title: string; test_id: string | null };

const CARD_COLUMNS =
  "id, deck_id, front, back, due, stability, difficulty, scheduled_days, learning_steps, reps, lapses, state, last_review";
const DECK_COLUMNS = "id, title, test_id";

// Postgres returns timestamptz as "2026-12-04T12:10:00+00:00"; normalize to the same ISO form the scheduler uses.
const iso = (s: string) => new Date(s).toISOString();

function cardFromDb(r: CardRow): Card {
  return {
    id: r.id,
    deckId: r.deck_id,
    front: r.front,
    back: r.back,
    due: iso(r.due),
    stability: r.stability,
    difficulty: r.difficulty,
    scheduledDays: r.scheduled_days,
    learningSteps: r.learning_steps,
    reps: r.reps,
    lapses: r.lapses,
    state: r.state as CardState,
    lastReview: r.last_review ? iso(r.last_review) : null,
  };
}

const deckFromDb = (r: DeckRow): Deck => ({ id: r.id, title: r.title, testId: r.test_id });

function check(error: { message: string; code?: string } | null, what: string): void {
  if (error) {
    throw Object.assign(new Error(`${what} failed${error.code ? ` (${error.code})` : ""}: ${error.message}`), {
      code: error.code,
    });
  }
}

/** Postgres insufficient_privilege: what a row-level-security check reports when it rejects a write. */
const RLS_DENIED = "42501";
const isDenied = (error: { code?: string } | null) => error?.code === RLS_DENIED;

/** The one privileged call the repo needs: record_review, which only the service role may execute. */
export type RecordReviewRpc = (args: {
  p_user: string;
  p_card: string;
  p_expected_reps: number;
  p_next: Record<string, unknown>;
  p_log: Record<string, unknown>;
}) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;

/**
 * Study persistence. Everything runs as the student (RLS applies) except recordReview, which goes through the
 * narrow recordReviewRpc (service-role-only record_review function) with an explicit p_user. Every unexpected database error throws.
 */
export function supabaseStudyRepo(userClient: SupabaseClient, recordReviewRpc: RecordReviewRpc): StudyRepo {
  const ownsTest = async (testId: string): Promise<boolean> => {
    if (!isUuid(testId)) return false;
    const { data, error } = await userClient.from("tests").select("id").eq("id", testId).maybeSingle();
    check(error, "ownsTest");
    return data !== null;
  };

  const summarize = (rows: (DeckRow & { cards: { due: string }[] })[], now: Date): DeckSummary[] =>
    rows.map((r) => {
      const dues = r.cards.map((c) => new Date(c.due).getTime());
      const upcoming = dues.filter((t) => t > now.getTime());
      return {
        ...deckFromDb(r),
        cardCount: dues.length,
        dueCount: dues.length - upcoming.length,
        nextDueAt: upcoming.length ? new Date(Math.min(...upcoming)).toISOString() : null,
      };
    });

  return {
    async listDecks(userId, now) {
      const { data, error } = await userClient
        .from("decks")
        .select(`${DECK_COLUMNS}, cards(due)`)
        .eq("user_id", userId)
        .order("created_at", { ascending: false });
      check(error, "listDecks");
      return summarize((data ?? []) as unknown as (DeckRow & { cards: { due: string }[] })[], now);
    },
    async getDeck(userId, deckId, now) {
      if (!isUuid(deckId)) return null;
      const { data, error } = await userClient
        .from("decks")
        .select(`${DECK_COLUMNS}, cards(due)`)
        .eq("id", deckId)
        .eq("user_id", userId)
        .maybeSingle();
      check(error, "getDeck");
      return data ? summarize([data as unknown as DeckRow & { cards: { due: string }[] }], now)[0] : null;
    },
    async createDeck(userId, input) {
      if (input.testId && !(await ownsTest(input.testId))) return null;
      const { data, error } = await userClient
        .from("decks")
        .insert({ user_id: userId, title: input.title, test_id: input.testId })
        .select(DECK_COLUMNS)
        .single();
      if (isDenied(error)) return null;
      check(error, "createDeck");
      return deckFromDb(data as DeckRow);
    },
    async updateDeck(userId, deckId, input) {
      if (!isUuid(deckId)) return null;
      if (input.testId && !(await ownsTest(input.testId))) return null;
      const { data, error } = await userClient
        .from("decks")
        .update({ title: input.title, test_id: input.testId })
        .eq("id", deckId)
        .eq("user_id", userId)
        .select(DECK_COLUMNS)
        .maybeSingle();
      if (isDenied(error)) return null;
      check(error, "updateDeck");
      return data ? deckFromDb(data as DeckRow) : null;
    },
    async deleteDeck(userId, deckId) {
      if (!isUuid(deckId)) return false;
      const { data, error } = await userClient.from("decks").delete().eq("id", deckId).eq("user_id", userId).select("id");
      check(error, "deleteDeck");
      return (data?.length ?? 0) > 0;
    },
    async listCards(userId, deckId) {
      if (!isUuid(deckId)) return [];
      const { data, error } = await userClient
        .from("cards")
        .select(CARD_COLUMNS)
        .eq("deck_id", deckId)
        .eq("user_id", userId)
        .order("created_at", { ascending: true });
      check(error, "listCards");
      return ((data ?? []) as CardRow[]).map(cardFromDb);
    },
    async addCard(userId, deckId, input) {
      if (!isUuid(deckId)) return null;
      const { data, error } = await userClient
        .from("cards")
        .insert({ deck_id: deckId, user_id: userId, front: input.front, back: input.back })
        .select(CARD_COLUMNS)
        .single();
      if (isDenied(error)) return null; // the deck is not the student's
      check(error, "addCard");
      return cardFromDb(data as CardRow);
    },
    async updateCard(userId, cardId, input) {
      if (!isUuid(cardId)) return null;
      const { data, error } = await userClient
        .from("cards")
        .update({ front: input.front, back: input.back })
        .eq("id", cardId)
        .eq("user_id", userId)
        .select(CARD_COLUMNS)
        .maybeSingle();
      check(error, "updateCard");
      return data ? cardFromDb(data as CardRow) : null;
    },
    async deleteCard(userId, cardId) {
      if (!isUuid(cardId)) return false;
      const { data, error } = await userClient.from("cards").delete().eq("id", cardId).eq("user_id", userId).select("id");
      check(error, "deleteCard");
      return (data?.length ?? 0) > 0;
    },
    async getCard(userId, cardId) {
      if (!isUuid(cardId)) return null;
      const { data, error } = await userClient
        .from("cards")
        .select(CARD_COLUMNS)
        .eq("id", cardId)
        .eq("user_id", userId)
        .maybeSingle();
      check(error, "getCard");
      return data ? cardFromDb(data as CardRow) : null;
    },
    async dueCards(userId, deckId, now, limit) {
      if (!isUuid(deckId)) return [];
      const { data, error } = await userClient
        .from("cards")
        .select(CARD_COLUMNS)
        .eq("deck_id", deckId)
        .eq("user_id", userId)
        .lte("due", now.toISOString())
        .order("due", { ascending: true })
        .order("id", { ascending: true })
        .limit(limit);
      check(error, "dueCards");
      return ((data ?? []) as CardRow[]).map(cardFromDb);
    },
    async recordReview(userId, cardId, expectedReps, next, log): Promise<ReviewOutcome> {
      if (!isUuid(cardId)) return "not_found";
      const { data, error } = await recordReviewRpc({
        p_user: userId,
        p_card: cardId,
        p_expected_reps: expectedReps,
        p_next: {
          due: next.due,
          stability: next.stability,
          difficulty: next.difficulty,
          scheduled_days: next.scheduledDays,
          learning_steps: next.learningSteps,
          reps: next.reps,
          lapses: next.lapses,
          state: next.state,
          last_review: next.lastReview,
        },
        p_log: {
          rating: log.rating,
          state: log.state,
          due: log.due,
          stability: log.stability,
          difficulty: log.difficulty,
          scheduled_days: log.scheduledDays,
          learning_steps: log.learningSteps,
          reviewed_at: log.reviewedAt,
        },
      });
      check(error, "recordReview");
      if (data !== "recorded" && data !== "stale" && data !== "not_found") {
        throw new Error(`recordReview returned unexpected result: ${String(data)}`);
      }
      return data;
    },
  };
}
