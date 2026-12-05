import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ManageBillingButton } from "./manage-billing-button";

const CONFIRM = "A parent pays for this plan. Changes or cancellation will affect their card. Continue?";
const assign = vi.fn();
const fetchMock = vi.fn();

beforeEach(() => {
  assign.mockReset();
  fetchMock.mockReset().mockResolvedValue(Response.json({ url: "https://portal.stripe.test/x" }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("location", { ...window.location, assign });
});
afterEach(() => vi.unstubAllGlobals());

test("paidByParent: shows the confirm dialog and does not POST until confirmed", async () => {
  const user = userEvent.setup();
  render(<ManageBillingButton paidByParent />);
  await user.click(screen.getByRole("button", { name: "Manage billing" }));
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
  expect(screen.getByText(CONFIRM)).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() => expect(assign).toHaveBeenCalledWith("https://portal.stripe.test/x"));
  expect(fetchMock).toHaveBeenCalledWith("/api/billing/portal", { method: "POST" });
});

test("paidByParent: cancelling never POSTs", async () => {
  const user = userEvent.setup();
  render(<ManageBillingButton paidByParent />);
  await user.click(screen.getByRole("button", { name: "Manage billing" }));
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(fetchMock).not.toHaveBeenCalled();
});

test("not paid by parent: POSTs straight away without a dialog", async () => {
  const user = userEvent.setup();
  render(<ManageBillingButton paidByParent={false} />);
  await user.click(screen.getByRole("button", { name: "Manage billing" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await waitFor(() => expect(assign).toHaveBeenCalledWith("https://portal.stripe.test/x"));
  expect(fetchMock).toHaveBeenCalledWith("/api/billing/portal", { method: "POST" });
});
