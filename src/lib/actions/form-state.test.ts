import { expect, test } from "vitest";
import { formText, INITIAL_FORM_STATE } from "./form-state";

test("formText reads a field, and a missing one as an empty string", () => {
  const f = new FormData();
  f.set("a", "hello");
  expect(formText(f, "a")).toBe("hello");
  expect(formText(f, "missing")).toBe("");
});

test("the initial state has no error", () => {
  expect(INITIAL_FORM_STATE).toEqual({ error: null });
});
