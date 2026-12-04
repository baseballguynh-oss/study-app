"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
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

// Deck lists and the deck page both show counts, so every change refreshes the whole /decks tree.
const refresh = () => revalidatePath("/decks", "layout");

export async function createDeckAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const result = await service.createDeck(await repo(), userId, {
    title: text(formData, "title"),
    testId: text(formData, "testId") || null,
  });
  if (!result.ok) return fail(result.error);
  refresh();
  redirect(`/decks/${result.value.id}`);
}

export async function updateDeckAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const result = await service.updateDeck(await repo(), userId, text(formData, "deckId"), {
    title: text(formData, "title"),
    testId: text(formData, "testId") || null,
  });
  if (!result.ok) return fail(result.error);
  refresh();
  return { error: null };
}

export async function deleteDeckAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const result = await service.deleteDeck(await repo(), userId, text(formData, "deckId"));
  if (!result.ok) return fail("NOT_FOUND");
  refresh();
  redirect("/decks");
}

export async function addCardAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const result = await service.addCard(await repo(), userId, text(formData, "deckId"), {
    front: text(formData, "front"),
    back: text(formData, "back"),
  });
  if (!result.ok) return fail(result.error);
  refresh();
  return { error: null };
}

export async function updateCardAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const result = await service.updateCard(await repo(), userId, text(formData, "cardId"), {
    front: text(formData, "front"),
    back: text(formData, "back"),
  });
  if (!result.ok) return fail(result.error);
  refresh();
  return { error: null };
}

export async function deleteCardAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const result = await service.deleteCard(await repo(), userId, text(formData, "cardId"));
  if (!result.ok) return fail("NOT_FOUND");
  refresh();
  return { error: null };
}
