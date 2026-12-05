import { notFound, redirect } from "next/navigation";
import { beforeEach, expect, test, vi } from "vitest";
import { guarded } from "./guarded";

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
});

test("returns the value when the callback succeeds", async () => {
  expect(await guarded("t-action", "doIt", async () => 7)).toEqual({ ok: true, value: 7 });
  expect(errorLog).not.toHaveBeenCalled();
});

test("an unexpected throw becomes the generic form error and logs the tag, name and safe code only", async () => {
  const r = await guarded("t-action", "doIt", async () => {
    throw Object.assign(new Error("secret card text"), { code: "XX000" });
  });
  expect(r).toEqual({ ok: false, state: { error: "Something went wrong. Please try again." } });
  expect(errorLog.mock.calls).toEqual([["[t-action]", "doIt", "XX000"]]);
});

test("a code that is not a short identifier is logged as unknown", async () => {
  await guarded("t-action", "doIt", async () => {
    throw Object.assign(new Error("x"), { code: "mom@example.com" });
  });
  await guarded("t-action", "doIt", async () => {
    throw "a string";
  });
  expect(errorLog.mock.calls).toEqual([
    ["[t-action]", "doIt", "unknown"],
    ["[t-action]", "doIt", "unknown"],
  ]);
});

test("redirect and not-found control flow is rethrown, not swallowed", async () => {
  await expect(guarded("t-action", "doIt", async () => redirect("/x"))).rejects.toThrow("NEXT_REDIRECT");
  await expect(guarded("t-action", "doIt", async () => notFound())).rejects.toThrow();
  expect(errorLog).not.toHaveBeenCalled();
});
