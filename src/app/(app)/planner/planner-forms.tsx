"use client";

import { useActionState, useRef, type ReactNode } from "react";
import { useKeepOnError, type KeepFormAction } from "@/components/forms/use-keep-on-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type FormAction = KeepFormAction;

export type TestItem = { id: string; title: string; testDate: string; courseLabel: string | null };
export type AssignmentItem = { id: string; title: string; courseLabel: string | null; completed: boolean };

const INITIAL = { error: null as string | null };
const label40 = (title: string) => title.slice(0, 40);

function ErrorText({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  ) : null;
}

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
  const [state, run, pending] = useActionState(action, INITIAL);
  return (
    <>
      <form action={run} className="pt-1">
        <input type="hidden" name="assignmentId" value={assignmentId} />
        <input type="hidden" name="done" value={completed ? "false" : "true"} />
        <input
          type="checkbox"
          checked={completed}
          aria-disabled={pending}
          aria-label={`Mark done: ${label40(title)}`}
          onChange={(e) => {
            if (!pending) e.currentTarget.form?.requestSubmit();
          }}
        />
      </form>
      <ErrorText error={state.error} />
    </>
  );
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
  const [deleteState, runDelete, deleting] = useActionState(deleteAction, INITIAL);
  const label = label40(test.title);
  const course = test.courseLabel ?? "";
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
        <Button type="submit" variant="outline" disabled={deleting} aria-label={`Delete test: ${label}`}>
          Delete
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
  const [deleteState, runDelete, deleting] = useActionState(deleteAction, INITIAL);
  const label = label40(assignment.title);
  const course = assignment.courseLabel ?? "";
  const doneClass = assignment.completed ? "text-muted-foreground line-through" : "";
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
        </div>
      </div>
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
      <form action={runDelete}>
        <input type="hidden" name="assignmentId" value={assignment.id} />
        <ErrorText error={deleteState.error} />
        <Button type="submit" variant="outline" disabled={deleting} aria-label={`Delete assignment: ${label}`}>
          Delete
        </Button>
      </form>
    </li>
  );
}
