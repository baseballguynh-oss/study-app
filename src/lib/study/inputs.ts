import { COMMON_MESSAGES } from "@/lib/messages";
import type { Result } from "@/lib/result";
import { codePointLength, hasUnsafeText, toLf } from "@/lib/text/safety";

export type StudyErrorCode =
  | "TITLE_REQUIRED"
  | "TITLE_TOO_LONG"
  | "FRONT_REQUIRED"
  | "BACK_REQUIRED"
  | "TEXT_TOO_LONG"
  | "INVALID_TEXT"
  | "NOT_FOUND"
  | "UNEXPECTED";

export const STUDY_MESSAGES: Record<StudyErrorCode, string> = {
  TITLE_REQUIRED: "Give the deck a name.",
  TITLE_TOO_LONG: "Deck names can be up to 100 characters.",
  FRONT_REQUIRED: "The front of the card can't be empty.",
  BACK_REQUIRED: "The back of the card can't be empty.",
  TEXT_TOO_LONG: "Each side can be up to 2,000 characters.",
  ...COMMON_MESSAGES,
};

const TITLE_MAX = 100;
const SIDE_MAX = 2000;

export type DeckInput = { title: string; testId: string | null };
export type DeckError = "TITLE_REQUIRED" | "TITLE_TOO_LONG" | "INVALID_TEXT";

export function validateDeck(raw: { title: string; testId: string | null }): Result<DeckInput, DeckError> {
  const title = raw.title.trim();
  if (title === "") return { ok: false, error: "TITLE_REQUIRED" };
  // Check the raw text: trim() would silently drop edge characters like \v and \f before they were checked.
  if (hasUnsafeText(raw.title)) return { ok: false, error: "INVALID_TEXT" };
  if (codePointLength(title) > TITLE_MAX) return { ok: false, error: "TITLE_TOO_LONG" };
  return { ok: true, value: { title, testId: raw.testId ? raw.testId : null } };
}

export type CardInput = { front: string; back: string };
export type CardError = "FRONT_REQUIRED" | "BACK_REQUIRED" | "TEXT_TOO_LONG" | "INVALID_TEXT";

export function validateCard(raw: { front: string; back: string }): Result<CardInput, CardError> {
  const rawFront = toLf(raw.front);
  const rawBack = toLf(raw.back);
  const front = rawFront.trim();
  const back = rawBack.trim();
  if (front === "") return { ok: false, error: "FRONT_REQUIRED" };
  if (back === "") return { ok: false, error: "BACK_REQUIRED" };
  for (const side of [rawFront, rawBack]) {
    if (hasUnsafeText(side, { allowLineBreaks: true })) return { ok: false, error: "INVALID_TEXT" };
  }
  if (codePointLength(front) > SIDE_MAX || codePointLength(back) > SIDE_MAX) return { ok: false, error: "TEXT_TOO_LONG" };
  return { ok: true, value: { front, back } };
}
