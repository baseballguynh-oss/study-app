import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { requireStudent } from "@/lib/auth/page-access";
import { cardCountLabel } from "@/lib/study/labels";
import { getStudyRepo } from "@/lib/study/server";
import { createDeckAction } from "./actions";
import { NewDeckForm } from "./deck-forms";
import { loadTestOptions } from "./test-options";

export default function DecksPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <h1 className="text-2xl font-semibold">Decks</h1>
      <Suspense fallback={<p>Loading...</p>}>
        <DeckList />
      </Suspense>
    </main>
  );
}

async function DeckList() {
  const userId = await requireStudent();
  const repo = await getStudyRepo();
  const [decks, tests] = await Promise.all([repo.listDecks(userId, new Date()), loadTestOptions(userId)]);

  return (
    <>
      {decks.length === 0 ? (
        <p className="text-muted-foreground">No decks yet. Make your first one below.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {decks.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 rounded-md border p-3">
              <div>
                <Link href={`/decks/${d.id}`} className="font-medium underline-offset-4 hover:underline">
                  {d.title}
                </Link>
                <p className="text-sm text-muted-foreground">
                  {cardCountLabel(d.cardCount)} &middot; {d.dueCount} due
                </p>
              </div>
              {d.dueCount === 0 ? (
                <Button disabled>Review</Button>
              ) : (
                <Button asChild>
                  <Link href={`/decks/${d.id}/review`}>Review</Link>
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <section aria-labelledby="new-deck" className="flex flex-col gap-3">
        <h2 id="new-deck" className="text-lg font-semibold">
          New deck
        </h2>
        <NewDeckForm action={createDeckAction} tests={tests} />
      </section>
    </>
  );
}
