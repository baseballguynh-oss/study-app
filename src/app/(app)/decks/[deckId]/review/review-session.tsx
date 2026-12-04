"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { Card, Grade, ReviewOutcome } from "@/lib/study/types";

type GradeFn = (input: { cardId: string; expectedReps: number; grade: Grade }) => Promise<ReviewOutcome>;

export type ReviewSessionProps = {
  deckId: string;
  deckTitle: string;
  cards: Card[];
  nextDueAt: string | null;
  timeZone: string;
  grade: GradeFn;
  onBatchDone: () => void;
};

const GRADES: { grade: Grade; label: string }[] = [
  { grade: 1, label: "Again" },
  { grade: 2, label: "Hard" },
  { grade: 3, label: "Good" },
  { grade: 4, label: "Easy" },
];

/** Newer ICU puts a narrow no-break space before AM/PM; normalise to a plain space. */
function formatDue(iso: string, timeZone: string): string {
  const date = new Date(iso);
  const day = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long", month: "short", day: "numeric" }).format(date);
  const time = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(date);
  return `${day} at ${time}`.replace(/[\u202f\u00a0]/g, " ");
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;
}

/** Thin wrapper: refreshes the route for the next batch, and restarts the session when the batch changes. */
export function ReviewSessionWithRefresh(props: Omit<ReviewSessionProps, "onBatchDone">) {
  const router = useRouter();
  return <ReviewSession key={props.cards.map((c) => c.id).join(",")} {...props} onBatchDone={() => router.refresh()} />;
}

export function ReviewSession(props: ReviewSessionProps) {
  const { deckId, deckTitle, cards, nextDueAt, timeZone, grade, onBatchDone } = props;
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const card = cards[index];

  // A new batch always starts from the first card.
  const batchKey = cards.map((c) => c.id).join(",");
  const lastBatch = useRef(batchKey);
  useEffect(() => {
    if (lastBatch.current !== batchKey) {
      lastBatch.current = batchKey;
      setIndex(0);
      setRevealed(false);
    }
  }, [batchKey]);

  const submit = useCallback(
    async (g: Grade) => {
      if (!card || pendingRef.current) return;
      pendingRef.current = true;
      setPending(true);
      let outcome: ReviewOutcome;
      try {
        outcome = await grade({ cardId: card.id, expectedReps: card.reps, grade: g });
      } catch {
        toast("Couldn't save that grade. Please try again.");
        pendingRef.current = false;
        setPending(false);
        return;
      }
      if (outcome === "stale") toast("This card was already reviewed in another tab.");
      pendingRef.current = false;
      setPending(false);
      setRevealed(false);
      if (index + 1 >= cards.length) onBatchDone();
      setIndex(index + 1);
    },
    [card, grade, index, cards.length, onBatchDone],
  );

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || isTypingTarget(e.target)) return;
      if (!card) return;
      if (e.key === " ") {
        // Let buttons and links keep their native Space activation.
        const el = e.target instanceof HTMLElement ? e.target.tagName : "";
        if (revealed || el === "BUTTON" || el === "A") return;
        e.preventDefault();
        setRevealed(true);
      } else if (revealed && !pending && !e.repeat && ["1", "2", "3", "4"].includes(e.key)) {
        void submit(Number(e.key) as Grade);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [card, revealed, pending, submit]);

  if (cards.length === 0) {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold">{deckTitle}</h1>
        {nextDueAt ? (
          <>
            <p>All caught up! Next card is due {formatDue(nextDueAt, timeZone)}.</p>
            <Link href={`/decks/${deckId}`} className="underline">
              Back to deck
            </Link>
          </>
        ) : (
          <p>
            This deck has no cards yet.{" "}
            <Link href={`/decks/${deckId}`} className="underline">
              Add cards
            </Link>
          </p>
        )}
      </section>
    );
  }

  if (!card) {
    // Batch finished; waiting for the refreshed batch.
    return (
      <section className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold">{deckTitle}</h1>
        <p role="status">Loading more cards...</p>
        <div className="flex items-center gap-3">
          <Button type="button" onClick={() => onBatchDone()}>
            Check for more cards
          </Button>
          <Link href={`/decks/${deckId}`} className="underline">
            Back to deck
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{deckTitle}</h1>
      <p className="text-sm text-muted-foreground">
        Card {index + 1} of {cards.length}
      </p>
      <div className="flex flex-col gap-4 rounded-lg border p-6">
        <p className="whitespace-pre-wrap text-lg">{card.front}</p>
        {revealed && <p className="whitespace-pre-wrap border-t pt-4 text-lg">{card.back}</p>}
      </div>
      {revealed ? (
        <div className="grid grid-cols-4 gap-2">
          {GRADES.map((g) => (
            <Button key={g.grade} type="button" disabled={pending} onClick={() => void submit(g.grade)}>
              {g.label}
            </Button>
          ))}
        </div>
      ) : (
        <Button type="button" onClick={() => setRevealed(true)}>
          Show answer
        </Button>
      )}
    </section>
  );
}
