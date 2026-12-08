import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { requireStudent } from "@/lib/auth/page-access";
import { helpRepo } from "@/lib/help/server";
import type { HelpMode } from "@/lib/help/types";
import { getStudentProfile } from "@/lib/profile/student-profile";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { dayLabel, localDateOf } from "@/lib/time/local";
import { startTutorChat } from "./actions";

const MODE_LABELS: Record<HelpMode, string> = { guide: "Guide me", answer: "Answer it", tutor: "Tutor" };
const HISTORY_LIMIT = 50;

export default function HelpPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <Suspense fallback={<p>Loading...</p>}>
        <HelpHistory />
      </Suspense>
    </main>
  );
}

async function HelpHistory() {
  const userId = await requireStudent();
  const now = new Date();
  const { timeZone } = await getStudentProfile(await createSupabaseServerClient(), userId);
  const threads = await helpRepo().listThreads(userId, HISTORY_LIMIT);
  const today = localDateOf(now, timeZone);

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Help</h1>
        <form action={startTutorChat}>
          <Button type="submit">New tutor chat</Button>
        </form>
      </div>
      {threads.length === 0 ? (
        <p className="text-muted-foreground">No help chats yet. Open one from an assignment, or start a tutor chat.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {threads.map((t) => (
            <li key={t.id} className="flex flex-wrap items-baseline justify-between gap-2 rounded-md border p-3">
              <Link href={`/help/${t.id}`} className="font-medium underline">
                {t.title}
              </Link>
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium">{MODE_LABELS[t.mode]}</span>
                {dayLabel(localDateOf(new Date(t.updatedAt), timeZone), today)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
