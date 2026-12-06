import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

const toast = vi.fn();
vi.mock("sonner", () => ({ toast: (...a: unknown[]) => toast(...a) }));
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

import { ConnectionPanel, type ConnectionPanelProps } from "./connection-panel";

const syncNow = vi.fn(async () => ({ synced: true }));
const disconnect = vi.fn(async () => ({ error: null as string | null }));

beforeEach(() => {
  toast.mockReset();
  replace.mockReset();
  syncNow.mockClear();
  disconnect.mockReset().mockResolvedValue({ error: null });
});

const props = (over: Partial<ConnectionPanelProps> = {}): ConnectionPanelProps => ({
  state: "not_connected",
  lastSynced: null,
  notice: null,
  welcome: false,
  syncNow,
  disconnect,
  ...over,
});

const NOT_CONFIGURED = "Google Classroom isn't set up for this app yet. You can still add tests and assignments yourself.";
const NOT_CONNECTED =
  "Connect Google Classroom to bring in your classes, assignments and announcements automatically. We only ask to read them, never to change anything.";
const SCHOOL_BLOCKS = "If your school blocks it, no problem: you can add tests and assignments yourself.";
const NEEDS_RECONNECT = "Your Google Classroom connection stopped working. Reconnect to keep your classes up to date.";
const CONNECT_ERROR = "Something went wrong connecting Google Classroom. Please try again.";

test("every state is headed Google Classroom", () => {
  for (const state of ["not_configured", "not_connected", "connected", "needs_reconnect"] as const) {
    const { unmount } = render(<ConnectionPanel {...props({ state })} />);
    expect(screen.getByRole("heading", { name: "Google Classroom" })).toBeInTheDocument();
    unmount();
  }
});

test("not configured: explains and offers no connect button", () => {
  render(<ConnectionPanel {...props({ state: "not_configured" })} />);
  expect(screen.getByText(NOT_CONFIGURED)).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Connect Google Classroom" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

test("not connected: explains, links to the OAuth start route and reassures about school blocks", () => {
  render(<ConnectionPanel {...props({ state: "not_connected" })} />);
  expect(screen.getByText(NOT_CONNECTED)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Connect Google Classroom" })).toHaveAttribute("href", "/api/google/connect");
  expect(screen.getByText(SCHOOL_BLOCKS)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Disconnect" })).not.toBeInTheDocument();
});

test("connected: shows the last sync time and offers Sync now and Disconnect", () => {
  render(<ConnectionPanel {...props({ state: "connected", lastSynced: "5 minutes ago" })} />);
  expect(screen.getByText("Connected. Last synced 5 minutes ago.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Sync now" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Disconnect" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Connect Google Classroom" })).not.toBeInTheDocument();
});

test("connected before the first sync says the first sync is in progress", () => {
  render(<ConnectionPanel {...props({ state: "connected", lastSynced: null })} />);
  expect(screen.getByText("Connected. First sync in progress.")).toBeInTheDocument();
});

test("needs reconnect: explains and links Reconnect to the OAuth start route", () => {
  render(<ConnectionPanel {...props({ state: "needs_reconnect" })} />);
  expect(screen.getByText(NEEDS_RECONNECT)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Reconnect" })).toHaveAttribute("href", "/api/google/connect");
});

test("?status=connected shows the success toast once", async () => {
  render(<ConnectionPanel {...props({ state: "connected", notice: "connected" })} />);
  await waitFor(() => expect(toast).toHaveBeenCalledWith("Google Classroom connected."));
  expect(toast).toHaveBeenCalledTimes(1);
});

test.each([
  ["denied", "You didn't give access, so nothing was connected."],
  ["missing_scopes", "Please allow all the requested permissions so we can read your classes."],
  ["error", CONNECT_ERROR],
] as const)("?status=%s shows its message", (notice, text) => {
  render(<ConnectionPanel {...props({ notice })} />);
  expect(screen.getByRole("alert")).toHaveTextContent(text);
  expect(toast).not.toHaveBeenCalled();
});

test("no notice shows no alert and no toast, and leaves the URL alone", () => {
  render(<ConnectionPanel {...props()} />);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(toast).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});

test.each(["connected", "denied", "missing_scopes", "error"] as const)(
  "?status=%s is dropped from the URL once shown, so a reload does not repeat it",
  async (notice) => {
    render(<ConnectionPanel {...props({ notice })} />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/settings/classroom", { scroll: false }));
    expect(replace).toHaveBeenCalledTimes(1);
  },
);

test("dropping the status keeps welcome=1", async () => {
  render(<ConnectionPanel {...props({ notice: "denied", welcome: true })} />);
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/settings/classroom?welcome=1", { scroll: false }));
});

test("the notice stays on screen after the URL no longer carries it, and the toast does not repeat", async () => {
  const { rerender } = render(<ConnectionPanel {...props({ notice: "denied" })} />);
  await waitFor(() => expect(replace).toHaveBeenCalled());
  rerender(<ConnectionPanel {...props({ notice: null })} />);
  expect(screen.getByRole("alert")).toHaveTextContent("You didn't give access, so nothing was connected.");

  const second = render(<ConnectionPanel {...props({ state: "connected", notice: "connected" })} />);
  await waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
  second.rerender(<ConnectionPanel {...props({ state: "connected", notice: null })} />);
  second.rerender(<ConnectionPanel {...props({ state: "connected", notice: "connected" })} />);
  expect(toast).toHaveBeenCalledTimes(1);
});

test("welcome adds the One more step heading and a Skip for now link to the dashboard", () => {
  render(<ConnectionPanel {...props({ welcome: true })} />);
  expect(screen.getByRole("heading", { name: "One more step" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Google Classroom" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Skip for now" })).toHaveAttribute("href", "/dashboard");
});

test("without welcome there is no One more step heading or Skip link", () => {
  render(<ConnectionPanel {...props()} />);
  expect(screen.queryByText("One more step")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Skip for now" })).not.toBeInTheDocument();
});

test("Sync now asks the server to sync (it clamps the minimum age itself)", async () => {
  render(<ConnectionPanel {...props({ state: "connected", lastSynced: "1 hour ago" })} />);
  await userEvent.click(screen.getByRole("button", { name: "Sync now" }));
  await waitFor(() => expect(syncNow).toHaveBeenCalledWith({ minAgeMs: 0 }));
});

test("Disconnect calls the action; its error shows in an alert", async () => {
  disconnect.mockResolvedValue({ error: "Something went wrong. Please try again." });
  render(<ConnectionPanel {...props({ state: "connected", lastSynced: "1 hour ago" })} />);
  await userEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  await waitFor(() => expect(disconnect).toHaveBeenCalledTimes(1));
  expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong. Please try again.");
});
