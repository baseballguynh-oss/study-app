import { describe, expect, it } from "vitest";
import { costMicroUsd } from "./pricing";

describe("costMicroUsd", () => {
  it("prices haiku input and output per million tokens", () => {
    expect(costMicroUsd("claude-haiku-5-5", 1_000_000, 0)).toBe(100_000);
    expect(costMicroUsd("claude-haiku-5-5", 0, 1_000_000)).toBe(500_000);
  });
  it("rounds up", () => {
    expect(costMicroUsd("claude-haiku-5-5", 1, 1)).toBe(1);
    expect(costMicroUsd("claude-haiku-5-5", 0, 0)).toBe(0);
  });
  it("uses the fallback rate for an unknown model", () => {
    expect(costMicroUsd("mystery-model", 1_000_000, 0)).toBe(5_000_000);
    expect(costMicroUsd("mystery-model", 0, 1_000_000)).toBe(25_000_000);
  });
});
