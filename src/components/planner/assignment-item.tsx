import type { FormAction } from "@/lib/actions/form-state";
import type { Assignment } from "@/lib/planner/types";
import { dayLabel, localDateOf, timeLabelOf } from "@/lib/time/local";
import { DoneCheckbox } from "./done-checkbox";

/**
 * One assignment on the dashboard. `when` picks the due text: "day" ("Due Friday, Dec 4", for the Overdue list, relative
 * to `today`) or "time" ("Due 5:00 PM", under a day heading). Dates are read in the student's `timeZone`.
 */
export function AssignmentItem({
  assignment: a,
  timeZone,
  when,
  today,
  toggleAction,
}: {
  assignment: Assignment;
  timeZone: string;
  when: "day" | "time";
  today: string;
  toggleAction: FormAction;
}) {
  const done = a.completedAt !== null;
  const due = new Date(a.dueAt);
  const whenText = when === "day" ? `Due ${dayLabel(localDateOf(due, timeZone), today)}` : `Due ${timeLabelOf(due, timeZone)}`;
  return (
    <li className="flex items-start gap-3 rounded-md border p-3">
      <DoneCheckbox assignmentId={a.id} completed={done} title={a.title} action={toggleAction} />
      <div className="flex flex-1 flex-col gap-0.5">
        <span className={`font-medium ${done ? "text-muted-foreground line-through" : ""}`}>{a.title}</span>
        <span className="text-sm text-muted-foreground">
          {a.courseLabel ? `${a.courseLabel} \u00b7 ` : ""}
          {whenText}
        </span>
      </div>
    </li>
  );
}
