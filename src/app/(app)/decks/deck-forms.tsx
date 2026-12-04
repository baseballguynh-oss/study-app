"use client";

import { useActionState, useRef, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Card, Deck } from "@/lib/study/types";
import type { FormState } from "./actions";

export type FormAction = (prev: FormState, formData: FormData) => Promise<FormState>;
export type TestOption = { id: string; title: string };

const INITIAL: FormState = { error: null };
const textareaClass =
  "min-h-20 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";
const selectClass = "h-9 rounded-md border border-input bg-transparent px-3 text-sm";

/**
 * Runs a form action from onSubmit inside a transition instead of as `<form action>`. React resets a form after
 * any form action, which would wipe the student's text on a validation error; this way the fields keep their
 * values and a form that wants to clear itself on success does so in the action.
 */
function useKeepOnError(action: FormAction) {
  const [isPending, startTransition] = useTransition();
  const [state, run] = useActionState<FormState, FormData>(action, INITIAL);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => run(data));
  };
  return { state, onSubmit, isPending };
}

function ErrorText({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  ) : null;
}

function TestSelect({ tests, value }: { tests: TestOption[]; value: string | null }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="testId">Linked test</Label>
      <select id="testId" name="testId" defaultValue={value ?? ""} className={selectClass}>
        <option value="">No test</option>
        {tests.map((t) => (
          <option key={t.id} value={t.id}>
            {t.title}
          </option>
        ))}
      </select>
    </div>
  );
}

export function NewDeckForm({ action, tests }: { action: FormAction; tests: TestOption[] }) {
  const { state, onSubmit, isPending: pending } = useKeepOnError(action);
  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="new-title">Deck name</Label>
        <Input id="new-title" name="title" maxLength={100} />
      </div>
      <TestSelect tests={tests} value={null} />
      <ErrorText error={state.error} />
      <Button type="submit" disabled={pending}>
        Create deck
      </Button>
    </form>
  );
}

export function DeckSettingsForm({ action, deck, tests }: { action: FormAction; deck: Deck; tests: TestOption[] }) {
  const { state, onSubmit, isPending: pending } = useKeepOnError(action);
  return (
    // Keyed on the saved values: after a save the uncontrolled fields remount with the stored, trimmed text.
    <form
      key={`${deck.title}\u0000${deck.testId ?? ""}`}
      method="post"
      onSubmit={onSubmit}
      className="flex flex-col gap-3"
    >
      <input type="hidden" name="deckId" value={deck.id} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="title">Deck name</Label>
        <Input id="title" name="title" defaultValue={deck.title} maxLength={100} />
      </div>
      <TestSelect tests={tests} value={deck.testId} />
      <ErrorText error={state.error} />
      <Button type="submit" disabled={pending}>
        Save
      </Button>
    </form>
  );
}

export function DeleteDeckForm({ action, deckId }: { action: FormAction; deckId: string }) {
  const [state, run, pending] = useActionState(action, INITIAL);
  return (
    <form
      action={run}
      onSubmit={(e) => {
        if (!confirm("Delete this deck and all its cards?")) e.preventDefault();
      }}
      className="flex flex-col gap-2"
    >
      <input type="hidden" name="deckId" value={deckId} />
      <ErrorText error={state.error} />
      <Button type="submit" variant="destructive" disabled={pending}>
        Delete deck
      </Button>
    </form>
  );
}

export function AddCardForm({ action, deckId }: { action: FormAction; deckId: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const frontRef = useRef<HTMLTextAreaElement>(null);
  // The form is cleared only on success.
  const { state, onSubmit, isPending } = useKeepOnError(async (prev, formData) => {
    const next = await action(prev, formData);
    if (next.error === null) {
      formRef.current?.reset();
      frontRef.current?.focus();
    }
    return next;
  });

  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} className="flex flex-col gap-3">
      <input type="hidden" name="deckId" value={deckId} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="front">Front</Label>
        <textarea ref={frontRef} id="front" name="front" maxLength={2000} className={textareaClass} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="back">Back</Label>
        <textarea id="back" name="back" maxLength={2000} className={textareaClass} />
      </div>
      <ErrorText error={state.error} />
      <Button type="submit" disabled={isPending}>
        Add card
      </Button>
    </form>
  );
}

export function CardRow({
  card,
  updateAction,
  deleteAction,
}: {
  card: Card;
  updateAction: FormAction;
  deleteAction: FormAction;
}) {
  const { state: updateState, onSubmit: onUpdate, isPending: updating } = useKeepOnError(updateAction);
  const [deleteState, runDelete, deleting] = useActionState(deleteAction, INITIAL);
  const label = card.front.slice(0, 40);
  return (
    <li className="flex flex-col gap-2 rounded-md border p-3">
      <p className="whitespace-pre-wrap text-sm font-medium">{card.front}</p>
      <p className="whitespace-pre-wrap text-sm text-muted-foreground">{card.back}</p>
      <details>
        <summary className="cursor-pointer text-sm" aria-label={`Edit card: ${label}`}>
          Edit
        </summary>
        <form
          key={`${card.front}\u0000${card.back}`}
          method="post"
          onSubmit={onUpdate}
          className="mt-2 flex flex-col gap-2"
        >
          <input type="hidden" name="cardId" value={card.id} />
          <Label htmlFor={`front-${card.id}`}>Front</Label>
          <textarea
            id={`front-${card.id}`}
            name="front"
            defaultValue={card.front}
            maxLength={2000}
            className={textareaClass}
          />
          <Label htmlFor={`back-${card.id}`}>Back</Label>
          <textarea
            id={`back-${card.id}`}
            name="back"
            defaultValue={card.back}
            maxLength={2000}
            className={textareaClass}
          />
          <ErrorText error={updateState.error} />
          <Button type="submit" disabled={updating}>
            Save card
          </Button>
        </form>
      </details>
      <form action={runDelete}>
        <input type="hidden" name="cardId" value={card.id} />
        <ErrorText error={deleteState.error} />
        <Button type="submit" variant="outline" disabled={deleting} aria-label={`Delete card: ${label}`}>
          Delete card
        </Button>
      </form>
    </li>
  );
}
