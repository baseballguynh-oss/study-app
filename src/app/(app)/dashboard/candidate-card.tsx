"use client";

import { useActionState, useId, useState } from "react";
import { ErrorText } from "@/components/forms/error-text";
import { shortLabel } from "@/components/forms/short-label";
import { useKeepOnError } from "@/components/forms/use-keep-on-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { INITIAL_FORM_STATE, type FormAction } from "@/lib/actions/form-state";

/** "Is this a test?" for a detected test: confirm it, fix its date, or dismiss it. The card leaves the list after success. */
export function CandidateCard({
  candidate,
  prompt,
  min,
  max,
  confirmAction,
  dismissAction,
}: {
  candidate: { id: string; title: string; testDate: string };
  prompt: string;
  /** Earliest and latest pickable test dates (yyyy-mm-dd, student's today and a year out). */
  min: string;
  max: string;
  confirmAction: FormAction;
  dismissAction: FormAction;
}) {
  const promptId = useId();
  const dateId = useId();
  const formId = useId();
  const label = shortLabel(candidate.title);
  const [editing, setEditing] = useState(false);
  const [confirmState, runConfirm, confirming] = useActionState(confirmAction, INITIAL_FORM_STATE);
  const [dismissState, runDismiss, dismissing] = useActionState(dismissAction, INITIAL_FORM_STATE);
  const { state: saveState, onSubmit, isPending: saving } = useKeepOnError(confirmAction);

  return (
    <section aria-labelledby={promptId} className="flex flex-col gap-3 rounded-md border p-4">
      <p id={promptId} className="font-medium">
        {prompt}
      </p>
      <div className="flex flex-wrap gap-2">
        <form action={runConfirm}>
          <input type="hidden" name="testId" value={candidate.id} />
          <Button type="submit" disabled={confirming} aria-label={`Confirm: ${label}`}>
            Confirm
          </Button>
        </form>
        <Button
          type="button"
          variant="outline"
          aria-label={`Edit date: ${label}`}
          aria-expanded={editing}
          aria-controls={editing ? formId : undefined}
          onClick={() => setEditing((v) => !v)}
        >
          Edit date
        </Button>
        <form action={runDismiss}>
          <input type="hidden" name="testId" value={candidate.id} />
          <Button type="submit" variant="outline" disabled={dismissing} aria-label={`Dismiss: ${label}`}>
            Dismiss
          </Button>
        </form>
      </div>
      {editing ? (
        <form id={formId} method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
          <input type="hidden" name="testId" value={candidate.id} />
          <input type="hidden" name="mode" value="edit" />
          <Label htmlFor={dateId}>Test date</Label>
          <Input
            id={dateId}
            name="testDate"
            type="date"
            required
            min={min}
            max={max}
            defaultValue={candidate.testDate}
          />
          <ErrorText error={saveState.error} />
          <Button type="submit" disabled={saving}>
            Save and confirm
          </Button>
        </form>
      ) : null}
      <ErrorText error={confirmState.error} />
      <ErrorText error={dismissState.error} />
    </section>
  );
}
