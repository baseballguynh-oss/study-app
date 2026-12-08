import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import {
  FREE_DAILY_HELP_USES,
  FREE_SESSION_MESSAGES,
} from "@/lib/paywall/features";
import { UpgradeModal, type ParentLinkResult } from "./upgrade-modal";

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
    screen.getByRole("heading", {
      name: `You've used your ${FREE_DAILY_HELP_USES} free help sessions today`,
    }),
  ).toBeInTheDocument();
  expect(screen.getByText(/resets at/i)).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Upgrade for $9.99/month" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Ask a parent to pay" }),
  ).toBeInTheDocument();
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
  expect(
    screen.getByRole("heading", { name: "This is a Premium feature" }),
  ).toBeInTheDocument();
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
  await userEvent.click(
    screen.getByRole("button", { name: "Upgrade for $9.99/month" }),
  );
  expect(onUpgrade).toHaveBeenCalledTimes(1);
});

function renderModal(
  props: Partial<React.ComponentProps<typeof UpgradeModal>> = {},
) {
  return render(
    <UpgradeModal
      open
      reason="PREMIUM_FEATURE"
      onOpenChange={noop}
      onUpgrade={noop}
      onAskParent={async () => "sent"}
      {...props}
    />,
  );
}

async function openParentForm() {
  await userEvent.click(
    screen.getByRole("button", { name: "Ask a parent to pay" }),
  );
}

async function submitParent(email = "mom@example.com") {
  await userEvent.type(screen.getByLabelText("Parent email"), email);
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
}

test("SESSION_LIMIT shows its copy with 15", () => {
  renderModal({ reason: "SESSION_LIMIT" });
  expect(FREE_SESSION_MESSAGES).toBe(15);
  expect(
    screen.getByRole("heading", { name: "This chat is full for today" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText(
      `Free help chats hold up to ${FREE_SESSION_MESSAGES} of your messages a day. Come back tomorrow to keep going, or go Premium for unlimited help.`,
    ),
  ).toBeInTheDocument();
});

test("double-click Upgrade runs once and shows the in-flight label", async () => {
  let release!: () => void;
  const onUpgrade = vi.fn(() => new Promise<void>((r) => (release = r)));
  renderModal({ onUpgrade });
  const button = screen.getByRole("button", {
    name: "Upgrade for $9.99/month",
  });
  await userEvent.dblClick(button);
  expect(onUpgrade).toHaveBeenCalledTimes(1);
  const busy = screen.getByRole("button", { name: "Opening checkout\u2026" });
  expect(busy).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Ask a parent to pay" }),
  ).toBeDisabled();
  release();
  expect(
    await screen.findByRole("button", { name: "Upgrade for $9.99/month" }),
  ).toBeEnabled();
});

test("Upgrade re-enables when onUpgrade rejects", async () => {
  const onUpgrade = vi.fn(async () => {
    throw new Error("boom");
  });
  renderModal({ onUpgrade });
  await userEvent.click(
    screen.getByRole("button", { name: "Upgrade for $9.99/month" }),
  );
  expect(
    await screen.findByRole("button", { name: "Upgrade for $9.99/month" }),
  ).toBeEnabled();
});

test("Send is guarded while the parent request runs", async () => {
  let release!: (r: ParentLinkResult) => void;
  const onAskParent = vi.fn(
    () => new Promise<ParentLinkResult>((r) => (release = r)),
  );
  renderModal({ onAskParent });
  await openParentForm();
  await userEvent.type(
    screen.getByLabelText("Parent email"),
    "mom@example.com",
  );
  await userEvent.dblClick(screen.getByRole("button", { name: "Send" }));
  expect(onAskParent).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Sending\u2026" })).toBeDisabled();
  release("sent");
  expect(await screen.findByRole("status")).toHaveTextContent(/Sent!/);
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
});

test("onAskParent rejection re-enables the form", async () => {
  renderModal({
    onAskParent: async () => {
      throw new Error("network");
    },
  });
  await openParentForm();
  await submitParent();
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Something went wrong. Please try again.",
  );
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
});

test.each([
  ["sent", "Sent! We emailed your parent a secure payment link."],
  ["rate_limited", "You've sent too many requests today. Try again tomorrow."],
  ["already_premium", "You already have Premium."],
  ["error", "Something went wrong. Please try again."],
] as const)("parent %s path shows its copy", async (result, copy) => {
  renderModal({ onAskParent: async () => result });
  await openParentForm();
  await submitParent();
  expect(await screen.findByRole("status")).toHaveTextContent(copy);
});

test("status region starts empty", async () => {
  renderModal();
  await openParentForm();
  const status = screen.getByRole("status");
  expect(status).toBeEmptyDOMElement();
});

test("Back returns to the upgrade view", async () => {
  renderModal();
  await openParentForm();
  expect(
    screen.getByRole("heading", { name: "Ask a parent to pay" }),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(
    screen.getByRole("heading", { name: "This is a Premium feature" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Upgrade for $9.99/month" }),
  ).toBeInTheDocument();
});

test("reopen resets the parent form", async () => {
  const props = {
    reason: "PREMIUM_FEATURE" as const,
    onOpenChange: noop,
    onUpgrade: noop,
    onAskParent: async () => "sent" as const,
  };
  const { rerender } = render(<UpgradeModal open {...props} />);
  await openParentForm();
  await submitParent();
  await screen.findByText(/Sent!/);
  rerender(<UpgradeModal open={false} {...props} />);
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  rerender(<UpgradeModal open {...props} />);
  expect(
    screen.getByRole("heading", { name: "This is a Premium feature" }),
  ).toBeInTheDocument();
  await openParentForm();
  expect(screen.getByLabelText("Parent email")).toHaveValue("");
  expect(screen.getByRole("status")).toBeEmptyDOMElement();
});

test("invalid resetsAt shows no time", () => {
  renderModal({ reason: "DAILY_LIMIT", resetsAt: "not-a-date" });
  expect(screen.queryByText(/Invalid Date/)).not.toBeInTheDocument();
  expect(screen.queryByText(/resets at/i)).not.toBeInTheDocument();
  expect(screen.getByText(/Go Premium for unlimited help/)).toBeInTheDocument();
});

test("no resetsAt omits the reset line", () => {
  renderModal({ reason: "DAILY_LIMIT" });
  expect(screen.queryByText(/resets/i)).not.toBeInTheDocument();
  expect(
    screen.getByText("Go Premium for unlimited help."),
  ).toBeInTheDocument();
});

describe("reset time zone", () => {
  const original = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "UTC";
  });
  afterAll(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });

  test("UTC fallback includes the date", () => {
    renderModal({ reason: "DAILY_LIMIT", resetsAt: "2026-12-08T00:00:00Z" });
    expect(screen.getByText(/resets at Dec 8, 12:00 AM/)).toBeInTheDocument();
  });
});
