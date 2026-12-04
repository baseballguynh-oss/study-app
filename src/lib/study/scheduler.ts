import { fsrs, generatorParameters, type Card as FsrsCard, type Grade as FsrsGrade } from "ts-fsrs";
import type { CardSchedule, CardState, Grade, ReviewLogEntry } from "./types";

// Defaults except fuzz, so due dates are deterministic.
const scheduler = fsrs(generatorParameters({ enable_fuzz: false }));

/** Apply one review to a card's schedule and return the new schedule plus the log of this review. */
export function gradeCard(card: CardSchedule, grade: Grade, now: Date): { next: CardSchedule; log: ReviewLogEntry } {
  const input: FsrsCard = {
    due: new Date(card.due),
    stability: card.stability,
    difficulty: card.difficulty,
    scheduled_days: card.scheduledDays,
    learning_steps: card.learningSteps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
    last_review: card.lastReview ? new Date(card.lastReview) : undefined,
  };
  const { card: out, log } = scheduler.next(input, now, grade as FsrsGrade);
  return {
    next: {
      due: out.due.toISOString(),
      stability: out.stability,
      difficulty: out.difficulty,
      scheduledDays: out.scheduled_days,
      learningSteps: out.learning_steps,
      reps: out.reps,
      lapses: out.lapses,
      state: out.state as CardState,
      lastReview: out.last_review ? out.last_review.toISOString() : null,
    },
    log: {
      rating: log.rating as Grade,
      state: log.state as CardState,
      due: log.due.toISOString(),
      stability: log.stability,
      difficulty: log.difficulty,
      scheduledDays: log.scheduled_days,
      learningSteps: log.learning_steps,
      reviewedAt: log.review.toISOString(),
    },
  };
}
