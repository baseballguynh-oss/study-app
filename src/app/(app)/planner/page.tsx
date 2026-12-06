import { Suspense } from "react";
import { requireStudent } from "@/lib/auth/page-access";
import { classroomStale } from "@/lib/classroom/stale";
import { getPlannerRepo } from "@/lib/planner/server";
import { getStudentTimeZone } from "@/lib/profile/student-time-zone";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { addDays, dayLabel, localDateOf, localTimeOf, timeLabelOf } from "@/lib/time/local";
import {
  addAssignmentAction,
  addTestAction,
  deleteAssignmentAction,
  deleteTestAction,
  editAssignmentAction,
  editTestAction,
  toggleAssignmentAction,
} from "./actions";
import { ClassroomAutoSync } from "../classroom-auto-sync";
import { AddAssignmentForm, AddTestForm, AssignmentRow, TestRow } from "./planner-forms";

export default function PlannerPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 p-6">
      <h1 className="text-2xl font-semibold">Tests &amp; assignments</h1>
      <Suspense fallback={<p>Loading...</p>}>
        <Planner />
      </Suspense>
    </main>
  );
}

async function Planner() {
  const userId = await requireStudent();
  const now = new Date();
  const [repo, timeZone, stale] = await Promise.all([
    getPlannerRepo(),
    createSupabaseServerClient().then((supabase) => getStudentTimeZone(supabase, userId)),
    classroomStale(userId, now),
  ]);
  const today = localDateOf(now, timeZone);
  const dateBounds = { min: today, max: addDays(today, 365) };
  const dueFrom = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const [tests, assignments] = await Promise.all([
    repo.listTests(userId, { fromDate: today, statuses: ["confirmed"] }),
    repo.listAssignments(userId, { dueFrom, includeIncompleteBefore: true }),
  ]);

  return (
    <>
      <ClassroomAutoSync stale={stale} />
      <section aria-labelledby="tests-heading" className="flex flex-col gap-3">
        <h2 id="tests-heading" className="text-lg font-semibold">
          Tests
        </h2>
        {tests.length === 0 ? (
          <p className="text-muted-foreground">No upcoming tests. Add one below.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {tests.map((t) => (
              <TestRow
                key={t.id}
                {...dateBounds}
                test={{ id: t.id, title: t.title, testDate: t.testDate, courseLabel: t.courseLabel, source: t.source }}
                dayText={dayLabel(t.testDate, today)}
                editAction={editTestAction}
                deleteAction={deleteTestAction}
              />
            ))}
          </ul>
        )}
        <h3 className="font-medium">Add a test</h3>
        <AddTestForm action={addTestAction} {...dateBounds} />
      </section>

      <section aria-labelledby="assignments-heading" className="flex flex-col gap-3">
        <h2 id="assignments-heading" className="text-lg font-semibold">
          Assignments
        </h2>
        {assignments.length === 0 ? (
          <p className="text-muted-foreground">No assignments yet.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {assignments.map((a) => {
              const due = new Date(a.dueAt);
              return (
                <AssignmentRow
                  key={a.id}
                  assignment={{
                    id: a.id,
                    title: a.title,
                    courseLabel: a.courseLabel,
                    completed: a.completedAt !== null,
                    source: a.source,
                    link: a.link,
                  }}
                  dueDate={localDateOf(due, timeZone)}
                  dueTime={localTimeOf(due, timeZone)}
                  whenText={`${dayLabel(localDateOf(due, timeZone), today)} at ${timeLabelOf(due, timeZone)}`}
                  toggleAction={toggleAssignmentAction}
                  editAction={editAssignmentAction}
                  deleteAction={deleteAssignmentAction}
                />
              );
            })}
          </ul>
        )}
        <h3 className="font-medium">Add an assignment</h3>
        <AddAssignmentForm action={addAssignmentAction} />
      </section>
    </>
  );
}
