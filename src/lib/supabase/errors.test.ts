import { expect, test } from "vitest";
import { check, isRlsDenied, iso, RLS_DENIED } from "./errors";

test("check does nothing without an error", () => {
  expect(() => check(null, "x")).not.toThrow();
});

test("check throws with the Postgres code attached and the operation in the message", () => {
  const err = (() => {
    try {
      check({ message: "boom", code: "XX000" }, "listThings");
    } catch (e) {
      return e as Error & { code?: string };
    }
  })();
  expect(err?.code).toBe("XX000");
  expect(err?.message).toBe("listThings failed (XX000): boom");
});

test("check without a code still throws, with an undefined code", () => {
  expect(() => check({ message: "boom" }, "op")).toThrow("op failed: boom");
});

test("isRlsDenied recognises only insufficient_privilege", () => {
  expect(RLS_DENIED).toBe("42501");
  expect(isRlsDenied({ code: "42501" })).toBe(true);
  expect(isRlsDenied({ code: "23505" })).toBe(false);
  expect(isRlsDenied(null)).toBe(false);
});

test("iso normalises a Postgres timestamptz", () => {
  expect(iso("2026-12-04T12:10:00+00:00")).toBe("2026-12-04T12:10:00.000Z");
});
