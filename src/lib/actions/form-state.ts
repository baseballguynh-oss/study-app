// Plain module (not "use server"): a server-action file may export only async functions, so the shared form
// state shape lives here for the actions and the client forms alike.

export type FormState = { error: string | null };

export type FormAction = (prev: FormState, formData: FormData) => Promise<FormState>;

export const INITIAL_FORM_STATE: FormState = { error: null };

/** One text field from a submitted form; a missing field reads as "". */
export const formText = (formData: FormData, name: string): string => String(formData.get(name) ?? "");
