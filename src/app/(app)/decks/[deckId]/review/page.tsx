import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireStudent } from "@/lib/auth/page-access";
import { getStudentTimeZone } from "@/lib/profile/student-time-zone";
import { supabaseStudyRepo } from "@/lib/study/supabase-repo";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { gradeCardAction } from "./actions";
import { ReviewSessionWithRefresh } from "./review-session";

const BATCH_SIZE = 20;

export default function ReviewPage({ params }: { params: Promise<{ deckId: string }> }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <Suspense fallback={<p>Loading...</p>}>
        <Review params={params} />
      </Suspense>
    </main>
  );
}

async function Review({ params }: { params: Promise<{ deckId: string }> }) {
  const { deckId } = await params;
  const userId = await requireStudent();
  const supabase = await createSupabaseServerClient();
  const repo = supabaseStudyRepo(supabase, createSupabaseAdminClient());
  const now = new Date();
  const deck = await repo.getDeck(userId, deckId, now);
  if (!deck) notFound();
  const [cards, timeZone] = await Promise.all([
    repo.dueCards(userId, deckId, now, BATCH_SIZE),
    getStudentTimeZone(supabase, userId),
  ]);

  return (
    <ReviewSessionWithRefresh
      deckId={deck.id}
      deckTitle={deck.title}
      cards={cards}
      nextDueAt={deck.nextDueAt}
      timeZone={timeZone}
      grade={gradeCardAction}
    />
  );
}
