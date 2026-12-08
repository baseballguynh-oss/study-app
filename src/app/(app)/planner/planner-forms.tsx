"use client";

import { useActionState, useRef, type FormEvent, type ReactNode } from "react";
import { ErrorText } from "@/components/forms/error-text";
import { shortLabel } from "@/components/forms/short-label";
import { useKeepOnError } from "@/components/forms/use-keep-on-error";
import { HelpButtons } from "@/components/help/help-buttons";
import { ClassroomSource } from "@/components/planner/assignment-item";
import { DoneCheckbox } from "@/components/planner/done-checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { INITIAL_FORM_STATE, type FormAction } from "@/lib/actions/form-state";

export type TestItem = {
  id: string;
  title: string;
  testDate: string;
  courseLabel: string | null;
  /** A detected (Classroom) test is dismissed rather than deleted. Missing means manual. */
  source?: "manual" | "detected";
};
export type AssignmentItem = {
  id: string;
  title: string;
  courseLabel: string | null;
  completed: boolean;
  /** A Classroom assignment is read-only here and hidden rather than deleted. Missing means manual. */
  source?: "manual" | "classroom";
  link?: string | null;
};

const HIDE_CONFIRM = "Hide this assignment? It won't come back when Classroom syncs.";

function confirmHide(e: FormEvent<HTMLFormElement>) {
  if (!confirm(HIDE_CONFIRM)) e.preventDefault();
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

type DateBounds = { min: string; max: string };

function TestFields({
  prefix,
  title,
  testDate,
  course,
  min,
  max,
}: DateBounds & { prefix: string; title: string; testDate: string; course: string }) {
  return (
    <>
      <Field id={`${prefix}-title`} label="Title">
        <Input id={`${prefix}-title`} name="title" defaultValue={title} maxLength={120} />
      </Field>
      <Field id={`${prefix}-date`} label="Date">
        <Input id={`${prefix}-date`} name="testDate" type="date" min={min} max={max} defaultValue={testDate} />
      </Field>
      <Field id={`${prefix}-course`} label="Course (optional)">
        <Input id={`${prefix}-course`} name="courseLabel" defaultValue={course} maxLength={80} />
      </Field>
    </>
  );
}

function AssignmentFields({
  prefix,
  title,
  dueDate,
  dueTime,
  course,
}: {
  prefix: string;
  title: string;
  dueDate: string;
  dueTime: string;
  course: string;
}) {
  return (
    <>
      <Field id={`${prefix}-title`} label="Title">
        <Input id={`${prefix}-title`} name="title" defaultValue={title} maxLength={200} />
      </Field>
      <Field id={`${prefix}-due-date`} label="Due date">
        <Input id={`${prefix}-due-date`} name="dueDate" type="date" defaultValue={dueDate} />
      </Field>
      <Field id={`${prefix}-due-time`} label="Due time (optional)">
        <Input id={`${prefix}-due-time`} name="dueTime" type="time" defaultValue={dueTime} />
      </Field>
      <Field id={`${prefix}-course`} label="Course (optional)">
        <Input id={`${prefix}-course`} name="courseLabel" defaultValue={course} maxLength={80} />
      </Field>
    </>
  );
}

export function AddTestForm({ action, min, max }: DateBounds & { action: FormAction }) {
  const formRef = useRef<HTMLFormElement>(null);
  // Cleared only on success, so a validation error keeps what was typed.
  const { state, onSubmit, isPending } = useKeepOnError(async (prev, formData) => {
    const next = await action(prev, formData);
    if (next.error === null) formRef.current?.reset();
    return next;
  });
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} className="flex flex-col gap-3">
      <TestFields prefix="new-test" title="" testDate="" course="" min={min} max={max} />
      <ErrorText error={state.error} />
      <Button type="submit" disabled={isPending}>
        Add test
      </Button>
    </form>
  );
}

export function AddAssignmentForm({ action }: { action: FormAction }) {
  const formRef = useRef<HTMLFormElement>(null);
  const { state, onSubmit, isPending } = useKeepOnError(async (prev, formData) => {
    const next = await action(prev, formData);
    if (next.error === null) formRef.current?.reset();
    return next;
  });
  return (
    <form ref={formRef} method="post" onSubmit={onSubmit} className="flex flex-col gap-3">
      <AssignmentFields prefix="new-assignment" title="" dueDate="" dueTime="" course="" />
      <p className="text-sm text-muted-foreground">No time? We&apos;ll use 11:59 PM.</p>
      <ErrorText error={state.error} />
      <Button type="submit" disabled={isPending}>
        Add assignment
      </Button>
    </form>
  );
}

export function TestRow({
  test,
  dayText,
  min,
  max,
  editAction,
  deleteAction,
}: DateBounds & {
  test: TestItem;
  dayText: string;
  editAction: FormAction;
  deleteAction: FormAction;
}) {
  const { state: editState, onSubmit, isPending: saving } = useKeepOnError(editAction);
  const [deleteState, runDelete, deleting] = useActionState(deleteAction, INITIAL_FORM_STATE);
  const label = shortLabel(test.title);
  const course = test.courseLabel ?? "";
  // The remove action dismisses a detected test (a sync would bring a deleted one back).
  const removeLabel = test.source === "detected" ? "Dismiss" : "Delete";
  return (
    <li className="flex flex-col gap-2 rounded-md border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium">{test.title}</span>
        <span className="text-sm text-muted-foreground">{dayText}</span>
      </div>
      {test.courseLabel ? <p className="text-sm text-muted-foreground">{test.courseLabel}</p> : null}
      <details>
        <summary className="cursor-pointer text-sm" aria-label={`Edit test: ${label}`}>
          Edit
        </summary>
        <form
          // Keyed on the saved values: after a save the uncontrolled fields remount with the stored text.
          key={`${test.title}\u0000${test.testDate}\u0000${course}`}
          method="post"
          onSubmit={onSubmit}
          className="mt-2 flex flex-col gap-2"
        >
          <input type="hidden" name="testId" value={test.id} />
          <TestFields prefix={`test-${test.id}`} title={test.title} testDate={test.testDate} course={course} min={min} max={max} />
          <ErrorText error={editState.error} />
          <Button type="submit" disabled={saving}>
            Save test
          </Button>
        </form>
      </details>
      <form action={runDelete}>
        <input type="hidden" name="testId" value={test.id} />
        <ErrorText error={deleteState.error} />
        <Button type="submit" variant="outline" disabled={deleting} aria-label={`${removeLabel} test: ${label}`}>
          {removeLabel}
        </Button>
      </form>
    </li>
  );
}

export function AssignmentRow({
  assignment,
  dueDate,
  dueTime,
  whenText,
  toggleAction,
  editAction,
  deleteAction,
}: {
  assignment: AssignmentItem;
  dueDate: string;
  dueTime: string;
  whenText: string;
  toggleAction: FormAction;
  editAction: FormAction;
  deleteAction: FormAction;
}) {
  const { state: editState, onSubmit, isPending: saving } = useKeepOnError(editAction);
  const [deleteState, runDelete, deleting] = useActionState(deleteAction, INITIAL_FORM_STATE);
  const label = shortLabel(assignment.title);
  const course = assignment.courseLabel ?? "";
  const doneClass = assignment.completed ? "text-muted-foreground line-through" : "";
  // A Classroom assignment is read-only here; the remove action hides it for good, so Hide asks first.
  const synced = assignment.source === "classroom";
  const removeLabel = synced ? "Hide" : "Delete";
  return (
    <li className="flex flex-col gap-2 rounded-md border p-3">
      <div className="flex items-start gap-3">
        <DoneCheckbox assignmentId={assignment.id} completed={assignment.completed} title={assignment.title} action={toggleAction} />
        <div className="flex flex-1 flex-col gap-0.5">
          <span className={`font-medium ${doneClass}`}>{assignment.title}</span>
          <span className={`text-sm text-muted-foreground ${assignment.completed ? "line-through" : ""}`}>
            {assignment.courseLabel ? `${assignment.courseLabel} \u00b7 ` : ""}
            {whenText}
          </span>
          {synced ? <ClassroomSource link={assignment.link ?? null} title={assignment.title} /> : null}
          {assignment.completed ? null : <HelpButtons assignmentId={assignment.id} title={assignment.title} />}
        </div>
      </div>
      {synced ? null : (
        <details>
          <summary className="cursor-pointer text-sm" aria-label={`Edit assignment: ${label}`}>
            Edit
          </summary>
          <form
            key={`${assignment.title}\u0000${dueDate}\u0000${dueTime}\u0000${course}`}
            method="post"
            onSubmit={onSubmit}
            className="mt-2 flex flex-col gap-2"
          >
            <input type="hidden" name="assignmentId" value={assignment.id} />
            <AssignmentFields
              prefix={`assignment-${assignment.id}`}
              title={assignment.title}
              dueDate={dueDate}
              dueTime={dueTime}
              course={course}
            />
            <ErrorText error={editState.error} />
            <Button type="submit" disabled={saving}>
              Save assignment
            </Button>
          </form>
        </details>
      )}
      <form action={runDelete} onSubmit={synced ? confirmHide : undefined}>
        <input type="hidden" name="assignmentId" value={assignment.id} />
        <ErrorText error={deleteState.error} />
        <Button type="submit" variant="outline" disabled={deleting} aria-label={`${removeLabel} assignment: ${label}`}>
          {removeLabel}
        </Button>
      </form>
    </li>
  );
}
