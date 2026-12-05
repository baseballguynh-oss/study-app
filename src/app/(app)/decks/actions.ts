"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { formText as text, type FormState } from "@/lib/actions/form-state";
import { guarded } from "@/lib/actions/guarded";
import { requireStudent } from "@/lib/auth/page-access";
import { STUDY_MESSAGES, type StudyErrorCode } from "@/lib/study/inputs";
import * as service from "@/lib/study/service";
import { getStudyRepo } from "@/lib/study/server";

const fail = (code: StudyErrorCode): FormState => ({ error: STUDY_MESSAGES[code] });

const repo = getStudyRepo;

const guard = <T>(name: string, run: () => Promise<T>) => guarded("decks-action", name, run);

// Deck lists and the deck page both show counts, so every change refreshes the whole /decks tree. The dashboard's
// "Cards to review" lists decks too. (gradeCardAction deliberately revalidates nothing.)
function refresh() {
  revalidatePath("/decks", "layout");
  revalidatePath("/dashboard");
}

export async function createDeckAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const r = await guard("createDeck", async () =>
    service.createDeck(await repo(), userId, { title: text(formData, "title"), testId: text(formData, "testId") || null }),
  );
  if (!r.ok) return r.state;
  if (!r.value.ok) return fail(r.value.error);
  refresh();
  redirect(`/decks/${r.value.value.id}`);
}

export async function updateDeckAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const r = await guard("updateDeck", async () =>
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
  const r = await guard("deleteDeck", async () => service.deleteDeck(await repo(), userId, text(formData, "deckId")));
  if (!r.ok) return r.state;
  if (!r.value.ok) return fail(r.value.error);
  refresh();
  redirect("/decks");
}

export async function addCardAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const userId = await requireStudent();
  const r = await guard("addCard", async () =>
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
  const r = await guard("updateCard", async () =>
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
  const r = await guard("deleteCard", async () => service.deleteCard(await repo(), userId, text(formData, "cardId")));
  if (!r.ok) return r.state;
  if (!r.value.ok) return fail(r.value.error);
  refresh();
  return { error: null };
}
