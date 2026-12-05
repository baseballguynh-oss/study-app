import { expect, test } from "vitest";
import { shortLabel } from "./short-label";

test("shortLabel keeps short text and cuts long text at 40 code points by default", () => {
  expect(shortLabel("Bio quiz")).toBe("Bio quiz");
  expect(shortLabel("x".repeat(60))).toBe("x".repeat(40));
});

test("shortLabel never splits a surrogate pair", () => {
  const s = "\u{1F600}".repeat(41);
  expect(shortLabel(s)).toBe("\u{1F600}".repeat(40));
  expect(shortLabel(s, 2)).toBe("\u{1F600}\u{1F600}");
});
