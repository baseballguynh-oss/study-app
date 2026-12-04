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
  INVALID_TEXT: "Remove hidden special characters and try again.",
  NOT_FOUND: "That item no longer exists.",
  UNEXPECTED: "Something went wrong. Please try again.",
};

export type Validated<T, E extends StudyErrorCode> = { ok: true; value: T } | { ok: false; error: E };

const TITLE_MAX = 100;
const SIDE_MAX = 2000;

// Mirrors the database checks. Titles: every control character (C0, DEL, C1), so no newline or tab.
const TITLE_BAD = /[\u0000-\u001f\u007f-\u009f]/;
// Card text: same, except \t, \n and \r are allowed.
const CARD_BAD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
// Bidi override and isolate characters can disguise text. Zero-width joiners stay allowed (emoji).
const BIDI = /[\u202a-\u202e\u2066-\u2069]/;

// The database counts code points, not UTF-16 units.
const length = (s: string) => [...s].length;

export type DeckInput = { title: string; testId: string | null };
export type DeckError = "TITLE_REQUIRED" | "TITLE_TOO_LONG" | "INVALID_TEXT";

export function validateDeck(raw: { title: string; testId: string | null }): Validated<DeckInput, DeckError> {
  const title = raw.title.trim();
  if (title === "") return { ok: false, error: "TITLE_REQUIRED" };
  // Check the raw text: trim() would silently drop edge characters like \v and \f before they were checked.
  if (TITLE_BAD.test(raw.title) || BIDI.test(raw.title)) return { ok: false, error: "INVALID_TEXT" };
  if (length(title) > TITLE_MAX) return { ok: false, error: "TITLE_TOO_LONG" };
  return { ok: true, value: { title, testId: raw.testId ? raw.testId : null } };
}

export type CardInput = { front: string; back: string };
export type CardError = "FRONT_REQUIRED" | "BACK_REQUIRED" | "TEXT_TOO_LONG" | "INVALID_TEXT";

// Browsers submit textarea line breaks as CRLF; the database counts each character, so store plain LF.
const toLf = (s: string) => s.replace(/\r\n?/g, "\n");

export function validateCard(raw: { front: string; back: string }): Validated<CardInput, CardError> {
  const rawFront = toLf(raw.front);
  const rawBack = toLf(raw.back);
  const front = rawFront.trim();
  const back = rawBack.trim();
  if (front === "") return { ok: false, error: "FRONT_REQUIRED" };
  if (back === "") return { ok: false, error: "BACK_REQUIRED" };
  for (const side of [rawFront, rawBack]) {
    if (CARD_BAD.test(side) || BIDI.test(side)) return { ok: false, error: "INVALID_TEXT" };
  }
  if (length(front) > SIDE_MAX || length(back) > SIDE_MAX) return { ok: false, error: "TEXT_TOO_LONG" };
  return { ok: true, value: { front, back } };
}
