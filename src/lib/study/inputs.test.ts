import { describe, expect, test } from "vitest";
import { STUDY_MESSAGES, validateCard, validateDeck } from "./inputs";

describe("validateDeck", () => {
  test("trims the title and turns an empty testId into null", () => {
    expect(validateDeck({ title: "  Bio  ", testId: "" })).toEqual({ ok: true, value: { title: "Bio", testId: null } });
    expect(validateDeck({ title: "Bio", testId: "t1" })).toEqual({ ok: true, value: { title: "Bio", testId: "t1" } });
  });
  test("requires a title and caps it at 100", () => {
    expect(validateDeck({ title: "   ", testId: "" })).toEqual({ ok: false, error: "TITLE_REQUIRED" });
    expect(validateDeck({ title: "a".repeat(100), testId: "" }).ok).toBe(true);
    expect(validateDeck({ title: "a".repeat(101), testId: "" })).toEqual({ ok: false, error: "TITLE_TOO_LONG" });
  });
  test("rejects control characters including newline and tab, C1 and bidi overrides", () => {
    for (const bad of ["a\u0007", "a\nb", "a\tb", "a\u0085", "a\u007f", "a\u202eb", "a\u2066b", "a\u2069b"]) {
      expect(validateDeck({ title: bad, testId: "" })).toEqual({ ok: false, error: "INVALID_TEXT" });
    }
  });
  test("allows zero-width joiner for emoji", () => {
    expect(validateDeck({ title: "👩‍🔬 Lab", testId: "" }).ok).toBe(true);
  });
});

describe("validateCard", () => {
  test("accepts newlines, CRLF and tabs, and trims", () => {
    expect(validateCard({ front: "line1\nline2", back: " A " })).toEqual({
      ok: true,
      value: { front: "line1\nline2", back: "A" },
    });
    expect(validateCard({ front: "a\r\nb\tc", back: "x" }).ok).toBe(true);
  });
  test("requires both sides", () => {
    expect(validateCard({ front: "   ", back: "A" })).toEqual({ ok: false, error: "FRONT_REQUIRED" });
    expect(validateCard({ front: "Q", back: "" })).toEqual({ ok: false, error: "BACK_REQUIRED" });
  });
  test("caps each side at 2000", () => {
    expect(validateCard({ front: "a".repeat(2000), back: "b" }).ok).toBe(true);
    expect(validateCard({ front: "a".repeat(2001), back: "b" })).toEqual({ ok: false, error: "TEXT_TOO_LONG" });
    expect(validateCard({ front: "a", back: "b".repeat(2001) })).toEqual({ ok: false, error: "TEXT_TOO_LONG" });
  });
  test("rejects other control characters, C1 and bidi overrides", () => {
    for (const bad of ["a\u0007", "a\u000b", "a\u000c", "a\u0000", "a\u007f", "a\u0085", "a\u009f", "a\u202eb", "a\u2067b"]) {
      expect(validateCard({ front: bad, back: "B" })).toEqual({ ok: false, error: "INVALID_TEXT" });
      expect(validateCard({ front: "F", back: bad })).toEqual({ ok: false, error: "INVALID_TEXT" });
    }
  });
});

test("STUDY_MESSAGES has the exact copy", () => {
  expect(STUDY_MESSAGES).toEqual({
    TITLE_REQUIRED: "Give the deck a name.",
    TITLE_TOO_LONG: "Deck names can be up to 100 characters.",
    FRONT_REQUIRED: "The front of the card can't be empty.",
    BACK_REQUIRED: "The back of the card can't be empty.",
    TEXT_TOO_LONG: "Each side can be up to 2,000 characters.",
    INVALID_TEXT: "Remove hidden special characters and try again.",
    NOT_FOUND: "That item no longer exists.",
  });
});
