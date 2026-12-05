"use client";

import { useActionState } from "react";
import { ErrorText } from "@/components/forms/error-text";
import { shortLabel } from "@/components/forms/short-label";
import { INITIAL_FORM_STATE, type FormAction } from "@/lib/actions/form-state";

/**
 * The done checkbox for an assignment, shared by the planner rows and the dashboard. Pending state uses
 * aria-disabled and ignores changes instead of the disabled attribute, because a disabled control drops focus.
 */
export function DoneCheckbox({
  assignmentId,
  completed,
  title,
  action,
}: {
  assignmentId: string;
  completed: boolean;
  title: string;
  action: FormAction;
}) {
  const [state, run, pending] = useActionState(action, INITIAL_FORM_STATE);
  return (
    <div className="flex flex-col gap-1">
      <form action={run} className="pt-1">
        <input type="hidden" name="assignmentId" value={assignmentId} />
        <input type="hidden" name="done" value={completed ? "false" : "true"} />
        <input
          type="checkbox"
          checked={completed}
          aria-disabled={pending}
          aria-label={`Mark done: ${shortLabel(title)}`}
          onChange={(e) => {
            if (!pending) e.currentTarget.form?.requestSubmit();
          }}
        />
      </form>
      <ErrorText error={state.error} />
    </div>
  );
}
