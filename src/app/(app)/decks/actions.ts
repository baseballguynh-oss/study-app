"use server";

import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { requireStudent } from "@/lib/auth/page-access";
import { STUDY_MESSAGES, type StudyErrorCode } from "@/lib/study/inputs";
import * as service from "@/lib/study/service";
import { supabaseStudyRepo } from "@/lib/study/supabase-repo";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type FormState = { error: string | null };

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "");
const fail = (code: StudyErrorCode): FormState => ({ error: STUDY_MESSAGES[code] });

async function repo() {
  return supabaseStudyRepo(await createSupabaseServerClient(), createSupabaseAdminClient());
}

/**
 * Runs the repo-backed part of an action. An unexpected throw becomes a generic form error; the log carries the
 * action name and the error code or message only, never card text, titles or user ids. Next.js control flow
 * (redirect, not-found) is rethrown. Keep redirect() itself outside the callback.
 */
async function guarded<T>(name: string, run: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; state: FormState }> {
  try {
    return { ok: true, value: await run() };
  } catch (err) {
    unstable_rethrow(err);
    const code = (err as { code?: unknown } | null)?.code;
    console.error("[decks-action]", name, typeof code === "string" ? code : err instanceof Error ? err.message : "unknown error");
    return { ok: false, state: fail("UNEXPECTED") };
  }
}

// Deck lists and the deck page both show counts, so every change refreshes the whole /decks tree.
const refresh = () => revalidatePath("/decks", "layout");

export async function createDeckAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const r = await guarded("createDeck", async () =>
    service.createDeck(await repo(), userId, { title: text(formData, "title"), testId: text(formData, "testId") || null }),
  );
  if (!r.ok) return r.state;
  if (!r.value.ok) return fail(r.value.error);
  refresh();
  redirect(`/decks/${r.value.value.id}`);
}

export async function updateDeckAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const r = await guarded("updateDeck", async () =>
    service.updateDeck(await repo(), userId, text(formData, "deckId"), {
      title: text(formData, "title"),
      testId: text(formData, "testId") || null,
    }),
  );
  if (!r.ok) return r.state;
  if (!r.value.ok) return fail(r.value.error);
  refresh();
  return { error: null };
}

export async function deleteDeckAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const r = await guarded("deleteDeck", async () => service.deleteDeck(await repo(), userId, text(formData, "deckId")));
  if (!r.ok) return r.state;
  if (!r.value.ok) return fail(r.value.error);
  refresh();
  redirect("/decks");
}

export async function addCardAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const r = await guarded("addCard", async () =>
    service.addCard(await repo(), userId, text(formData, "deckId"), {
      front: text(formData, "front"),
      back: text(formData, "back"),
    }),
  );
  if (!r.ok) return r.state;
  if (!r.value.ok) return fail(r.value.error);
  refresh();
  return { error: null };
}

export async function updateCardAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const r = await guarded("updateCard", async () =>
    service.updateCard(await repo(), userId, text(formData, "cardId"), {
      front: text(formData, "front"),
      back: text(formData, "back"),
    }),
  );
  if (!r.ok) return r.state;
  if (!r.value.ok) return fail(r.value.error);
  refresh();
  return { error: null };
}

export async function deleteCardAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const r = await guarded("deleteCard", async () => service.deleteCard(await repo(), userId, text(formData, "cardId")));
  if (!r.ok) return r.state;
  if (!r.value.ok) return fail(r.value.error);
  refresh();
  return { error: null };
}
