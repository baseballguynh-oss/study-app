import Link from "next/link";
import { Suspense } from "react";
import { AssignmentItem } from "@/components/planner/assignment-item";
import { requireStudent } from "@/lib/auth/page-access";
import { classroomState } from "@/lib/classroom/stale";
import { buildDashboard, candidatePrompt } from "@/lib/planner/dashboard";
import { getPlannerRepo } from "@/lib/planner/server";
import { getStudentProfile } from "@/lib/profile/student-profile";
import { getStudyRepo } from "@/lib/study/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { addDays, localDateOf } from "@/lib/time/local";
import { confirmTestAction, dismissTestAction, toggleAssignmentAction } from "../planner/actions";
import { ClassroomAutoSync } from "../classroom-auto-sync";
import { CandidateCard } from "./candidate-card";

export default function DashboardPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <Suspense fallback={<p>Loading...</p>}>
        <Dashboard />
      </Suspense>
    </main>
  );
}

async function Dashboard() {
  // Server-side gate in addition to the proxy.
  const userId = await requireStudent();
  const now = new Date();
  const supabase = await createSupabaseServerClient();
  const [{ displayName, timeZone }, planner, study, classroom] = await Promise.all([
    getStudentProfile(supabase, userId),
    getPlannerRepo(),
    getStudyRepo(),
    classroomState(userId, now),
  ]);
  const today = localDateOf(now, timeZone);
  // One day of slack so time-zone grouping never drops today's test; buildDashboard filters exactly.
  const [tests, assignments, decks] = await Promise.all([
    planner.listTests(userId, { fromDate: addDays(today, -1), statuses: ["candidate", "confirmed"] }),
    // Recent work by date, plus every incomplete assignment however old, so overdue work stays visible.
    planner.listAssignments(userId, {
      dueFrom: new Date(now.getTime() - 30 * 86_400_000).toISOString(),
      includeIncompleteBefore: true,
    }),
    study.listDecks(userId, now),
  ]);
  const model = buildDashboard({ tests, assignments, decks, timeZone, now });
  const empty =
    model.candidates.length === 0 && model.overdue.length === 0 && model.days.length === 0 && model.reviewDecks.length === 0;

  return (
    <>
      <ClassroomAutoSync stale={classroom.stale} />
      <h1 className="text-2xl font-semibold">Welcome, {displayName ?? "friend"}</h1>

      {classroom.needsReconnect ? (
        <p role="status" className="rounded-md border p-3 text-sm">
          Your Google Classroom connection stopped working. Reconnect to keep your classes up to date.{" "}
          <Link href="/settings/classroom" className="underline">
            Reconnect
          </Link>
        </p>
      ) : null}

      {empty ? (
        <p className="text-muted-foreground">
          Nothing due yet. Add a test or assignment to see it here.{" "}
          <Link href="/planner" className="underline">
            Go to Tests &amp; assignments
          </Link>
        </p>
      ) : null}

      {model.candidates.length > 0 ? (
        <section aria-labelledby="candidates-heading" className="flex flex-col gap-3">
          <h2 id="candidates-heading" className="text-lg font-semibold">
            Is this a test?
          </h2>
          {model.candidates.map((t) => (
            <CandidateCard
              key={t.id}
              candidate={{ id: t.id, title: t.title, testDate: t.testDate }}
              prompt={candidatePrompt(t, model.today)}
              min={model.today}
              max={addDays(model.today, 365)}
              confirmAction={confirmTestAction}
              dismissAction={dismissTestAction}
            />
          ))}
        </section>
      ) : null}

      {model.overdue.length > 0 ? (
        <section aria-labelledby="overdue-heading" className="flex flex-col gap-3">
          <h2 id="overdue-heading" className="text-lg font-semibold">
            Overdue
          </h2>
          <ul className="flex flex-col gap-3">
            {model.overdue.map((a) => (
              <AssignmentItem
                key={a.id}
                assignment={a}
                timeZone={timeZone}
                when="day"
                today={model.today}
                toggleAction={toggleAssignmentAction}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {model.days.map((d) => (
        <section key={d.date} aria-labelledby={`day-${d.date}`} className="flex flex-col gap-3">
          <h2 id={`day-${d.date}`} className="text-lg font-semibold">
            {d.label}
          </h2>
          <ul className="flex flex-col gap-3">
            {d.tests.map((t) => (
              <li key={t.id} className="flex flex-wrap items-baseline gap-2 rounded-md border p-3">
                <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium">Test</span>
                <span className="font-medium">{t.title}</span>
                {t.courseLabel ? <span className="text-sm text-muted-foreground">{t.courseLabel}</span> : null}
              </li>
            ))}
            {d.assignments.map((a) => (
              <AssignmentItem
                key={a.id}
                assignment={a}
                timeZone={timeZone}
                when="time"
                today={model.today}
                toggleAction={toggleAssignmentAction}
              />
            ))}
          </ul>
        </section>
      ))}

      {model.reviewDecks.length > 0 ? (
        <section aria-labelledby="review-heading" className="flex flex-col gap-3">
          <h2 id="review-heading" className="text-lg font-semibold">
            Cards to review
          </h2>
          <ul className="flex flex-col gap-3">
            {model.reviewDecks.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 rounded-md border p-3">
                <span className="font-medium">{d.title}</span>
                <span className="flex items-center gap-3">
                  <span className="text-sm text-muted-foreground">{d.dueCount} due</span>
                  <Link href={`/decks/${d.id}/review`} aria-label={`Review ${d.title}`} className="underline">
                    Review
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
