import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { UpgradeModal } from "./upgrade-modal";

const noop = () => {};

test("DAILY_LIMIT copy shows when uses reset", () => {
  render(
    <UpgradeModal
      open
      reason="DAILY_LIMIT"
      resetsAt="2026-12-04T08:00:00Z"
      onOpenChange={noop}
      onUpgrade={noop}
      onAskParent={async () => "sent"}
    />,
  );
  expect(
    screen.getByRole("heading", { name: "You've used your 3 free help sessions today" }),
  ).toBeInTheDocument();
  expect(screen.getByText(/resets at/i)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Upgrade for $9.99/month" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Ask a parent to pay" })).toBeInTheDocument();
});

test("PREMIUM_FEATURE copy", () => {
  render(
    <UpgradeModal
      open
      reason="PREMIUM_FEATURE"
      onOpenChange={noop}
      onUpgrade={noop}
      onAskParent={async () => "sent"}
    />,
  );
  expect(screen.getByRole("heading", { name: "This is a Premium feature" })).toBeInTheDocument();
});

test("Upgrade button calls onUpgrade", async () => {
  const onUpgrade = vi.fn();
  render(
    <UpgradeModal
      open
      reason="PREMIUM_FEATURE"
      onOpenChange={noop}
      onUpgrade={onUpgrade}
      onAskParent={async () => "sent"}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Upgrade for $9.99/month" }));
  expect(onUpgrade).toHaveBeenCalledTimes(1);
});
