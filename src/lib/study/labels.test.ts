import { expect, test } from "vitest";
import { cardCountLabel } from "./labels";

test("pluralizes card counts", () => {
  expect(cardCountLabel(0)).toBe("0 cards");
  expect(cardCountLabel(1)).toBe("1 card");
  expect(cardCountLabel(2)).toBe("2 cards");
});
