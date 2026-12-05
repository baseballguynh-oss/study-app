import { describe, expect, test } from "vitest";
import { BIDI_CONTROLS, codePointLength, hasUnsafeText, toLf } from "./safety";

describe("codePointLength", () => {
  test("counts code points, not UTF-16 units", () => {
    expect(codePointLength("abc")).toBe(3);
    expect(codePointLength("\u{1F600}")).toBe(1);
    expect(codePointLength("")).toBe(0);
  });
});

describe("hasUnsafeText", () => {
  test("rejects C0, DEL and C1 controls, including tab and line breaks by default", () => {
    for (const c of ["\u0000", "\u0008", "\t", "\n", "\r", "\u000b", "\u000c", "\u001f", "\u007f", "\u0080", "\u009f"]) {
      expect(hasUnsafeText(`a${c}b`)).toBe(true);
    }
  });
  test("allowLineBreaks permits tab, LF and CR only", () => {
    for (const c of ["\t", "\n", "\r"]) expect(hasUnsafeText(`a${c}b`, { allowLineBreaks: true })).toBe(false);
    for (const c of ["\u0000", "\u0008", "\u000b", "\u000c", "\u000e", "\u001f", "\u007f", "\u0080", "\u009f"]) {
      expect(hasUnsafeText(`a${c}b`, { allowLineBreaks: true })).toBe(true);
    }
  });
  test("rejects bidi overrides and isolates in both modes", () => {
    for (const c of ["\u202a", "\u202e", "\u2066", "\u2069"]) {
      expect(hasUnsafeText(`a${c}b`)).toBe(true);
      expect(hasUnsafeText(`a${c}b`, { allowLineBreaks: true })).toBe(true);
    }
    expect(BIDI_CONTROLS.test("a\u202ab")).toBe(true);
  });
  test("allows ordinary text, emoji and zero-width joiners", () => {
    expect(hasUnsafeText("Caf\u00e9 \u{1F468}\u200d\u{1F469} 100%")).toBe(false);
  });
});

test("toLf normalises CRLF and lone CR", () => {
  expect(toLf("a\r\nb\rc\nd")).toBe("a\nb\nc\nd");
});
