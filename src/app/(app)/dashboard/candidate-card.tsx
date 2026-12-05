"use client";

import { useActionState, useId, useState } from "react";
import { useKeepOnError, type KeepFormAction } from "@/components/forms/use-keep-on-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const INITIAL = { error: null as string | null };

function ErrorText({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  ) : null;
}

/** "Is this a test?" for a detected test: confirm it, fix its date, or dismiss it. The card leaves the list after success. */
export function CandidateCard({
  candidate,
  prompt,
  confirmAction,
  dismissAction,
}: {
  candidate: { id: string; title: string; testDate: string };
  prompt: string;
  confirmAction: KeepFormAction;
  dismissAction: KeepFormAction;
}) {
  const promptId = useId();
  const dateId = useId();
  const [editing, setEditing] = useState(false);
  const [confirmState, runConfirm, confirming] = useActionState(confirmAction, INITIAL);
  const [dismissState, runDismiss, dismissing] = useActionState(dismissAction, INITIAL);
  const { state: saveState, onSubmit, isPending: saving } = useKeepOnError(confirmAction);

  return (
    <section aria-labelledby={promptId} className="flex flex-col gap-3 rounded-md border p-4">
      <p id={promptId} className="font-medium">
        {prompt}
      </p>
      <div className="flex flex-wrap gap-2">
        <form action={runConfirm}>
          <input type="hidden" name="testId" value={candidate.id} />
          <Button type="submit" disabled={confirming}>
            Confirm
          </Button>
        </form>
        <Button type="button" variant="outline" aria-expanded={editing} onClick={() => setEditing((v) => !v)}>
          Edit date
        </Button>
        <form action={runDismiss}>
          <input type="hidden" name="testId" value={candidate.id} />
          <Button type="submit" variant="outline" disabled={dismissing}>
            Dismiss
          </Button>
        </form>
      </div>
      {editing ? (
        <form method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
          <input type="hidden" name="testId" value={candidate.id} />
          <Label htmlFor={dateId}>Test date</Label>
          <Input id={dateId} name="testDate" type="date" defaultValue={candidate.testDate} />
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
