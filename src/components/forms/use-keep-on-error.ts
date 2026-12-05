"use client";

import { useActionState, useTransition, type FormEvent } from "react";

export type KeepFormState = { error: string | null };
export type KeepFormAction = (prev: KeepFormState, formData: FormData) => Promise<KeepFormState>;

const INITIAL: KeepFormState = { error: null };

/**
 * Runs a form action from onSubmit inside a transition instead of as `<form action>`. React resets a form after
 * any form action, which would wipe the student's text on a validation error; this way the fields keep their
 * values and a form that wants to clear itself on success does so in the action.
 */
export function useKeepOnError(action: KeepFormAction) {
  const [isPending, startTransition] = useTransition();
  const [state, run] = useActionState<KeepFormState, FormData>(action, INITIAL);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => run(data));
  };
  return { state, onSubmit, isPending };
}
