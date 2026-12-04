import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireStudent } from "@/lib/auth/page-access";
import { supabaseStudyRepo } from "@/lib/study/supabase-repo";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  addCardAction,
  deleteCardAction,
  deleteDeckAction,
  updateCardAction,
  updateDeckAction,
} from "../actions";
import { AddCardForm, CardRow, DeckSettingsForm, DeleteDeckForm } from "../deck-forms";

export default function DeckPage({ params }: { params: Promise<{ deckId: string }> }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <Suspense fallback={<p>Loading...</p>}>
        <DeckDetail params={params} />
      </Suspense>
    </main>
  );
}

async function DeckDetail({ params }: { params: Promise<{ deckId: string }> }) {
  const { deckId } = await params;
  const userId = await requireStudent();
  const repo = supabaseStudyRepo(await createSupabaseServerClient(), createSupabaseAdminClient());
  const deck = await repo.getDeck(userId, deckId, new Date());
  if (!deck) notFound();
  const cards = await repo.listCards(userId, deckId);

  return (
    <>
      <h1 className="text-2xl font-semibold">{deck.title}</h1>
      <p className="text-sm text-muted-foreground">
        {deck.cardCount} cards · {deck.dueCount} due
      </p>
      {deck.dueCount > 0 && (
        <Link href={`/decks/${deck.id}/review`} className="font-medium underline">
          Review {deck.dueCount} due
        </Link>
      )}
      {/* wired in Task 8: pass the student's upcoming tests */}
      <DeckSettingsForm action={updateDeckAction} deck={deck} tests={[]} />
      <section aria-labelledby="cards" className="flex flex-col gap-3">
        <h2 id="cards" className="text-lg font-semibold">
          Cards
        </h2>
        {cards.length === 0 ? (
          <p className="text-muted-foreground">No cards yet.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {cards.map((c) => (
              <CardRow key={c.id} card={c} updateAction={updateCardAction} deleteAction={deleteCardAction} />
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="add-card" className="flex flex-col gap-3">
        <h2 id="add-card" className="text-lg font-semibold">
          Add card
        </h2>
        <AddCardForm action={addCardAction} deckId={deck.id} />
      </section>
      <DeleteDeckForm action={deleteDeckAction} deckId={deck.id} />
    </>
  );
}
