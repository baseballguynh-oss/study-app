import { expect, test } from "vitest";
import { isPremiumStatus } from "./entitlement";

test.each([
  ["active", true],
  ["trialing", true],
  ["past_due", true],
  ["incomplete", false],
  ["incomplete_expired", false],
  ["unpaid", false],
  ["canceled", false],
  ["paused", false],
  [null, false],
  [undefined, false],
  ["", false],
])("%s -> %s", (s, want) => expect(isPremiumStatus(s)).toBe(want));
