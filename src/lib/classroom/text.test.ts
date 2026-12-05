import { cleanText, contentHash, safeClassroomLink } from "./text";

test("cleanText replaces bidi and control characters but keeps newline and tab", () => {
  expect(cleanText("a\u202eb\u0007c\nd", 300)).toBe("a b c\nd");
  expect(cleanText("a\tb\u0085c\u2066d", 300)).toBe("a\tb c d");
});
test("cleanText clamps by code points and never splits a surrogate pair", () => {
  expect(cleanText("\u{1F600}\u{1F600}\u{1F600}", 2)).toBe("\u{1F600}\u{1F600}");
});
test("cleanText trims", () => {
  expect(cleanText("  hi \n", 300)).toBe("hi");
});
test("safeClassroomLink accepts only classroom.google.com https links", () => {
  const ok = "https://classroom.google.com/c/x/a/y";
  expect(safeClassroomLink(ok)).toBe(ok);
  expect(safeClassroomLink("http://classroom.google.com/c/x")).toBeNull();
  expect(safeClassroomLink("https://evil.com/classroom.google.com")).toBeNull();
  expect(safeClassroomLink("javascript:alert(1)")).toBeNull();
  expect(safeClassroomLink(undefined)).toBeNull();
});
test("contentHash is stable and changes with any part", () => {
  const h = contentHash(["a", null, "b"]);
  expect(h).toMatch(/^[0-9a-f]{64}$/);
  expect(contentHash(["a", null, "b"])).toBe(h);
  expect(contentHash(["a", null, "c"])).not.toBe(h);
  expect(contentHash(["a", "", "b"])).not.toBe(h);
  expect(contentHash(["ab", null])).not.toBe(contentHash(["a", "b"]));
});
