import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { CandidateCard } from "./candidate-card";

type State = { error: string | null };
type Act = (prev: State, fd: FormData) => Promise<State>;
const candidate = { id: "t1", title: "Bio quiz", testDate: "2026-12-17" };
const PROMPT = "Looks like you have a Bio quiz on Dec 17 — right?";
const ok = vi.fn<Act>(async () => ({ error: null }));

function pending() {
  let release: () => void = () => {};
  const action = vi.fn<Act>(
    () =>
      new Promise<State>((resolve) => {
        release = () => resolve({ error: null });
      }),
  );
  return { action, release: () => release() };
}

test("renders the prompt, the buttons and a labelled region", () => {
  render(<CandidateCard candidate={candidate} prompt={PROMPT} confirmAction={ok} dismissAction={ok} />);
  expect(screen.getByRole("region", { name: PROMPT })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Edit date" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Dismiss" })).toBeInTheDocument();
  expect(screen.queryByLabelText("Test date")).not.toBeInTheDocument();
});

test("Confirm submits only the test id", async () => {
  const confirm = vi.fn<Act>(async () => ({ error: null }));
  render(<CandidateCard candidate={candidate} prompt={PROMPT} confirmAction={confirm} dismissAction={ok} />);
  await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await vi.waitFor(() => expect(confirm).toHaveBeenCalled());
  const fd = confirm.mock.calls[0][1];
  expect(fd.get("testId")).toBe("t1");
  expect(fd.get("testDate")).toBeNull();
});

test("Dismiss submits the test id to the dismiss action", async () => {
  const dismiss = vi.fn<Act>(async () => ({ error: null }));
  render(<CandidateCard candidate={candidate} prompt={PROMPT} confirmAction={ok} dismissAction={dismiss} />);
  await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  await vi.waitFor(() => expect(dismiss).toHaveBeenCalled());
  expect(dismiss.mock.calls[0][1].get("testId")).toBe("t1");
});

test("Edit date reveals a date input prefilled with the candidate's date; Save and confirm submits testId and testDate", async () => {
  const confirm = vi.fn<Act>(async () => ({ error: null }));
  render(<CandidateCard candidate={candidate} prompt={PROMPT} confirmAction={confirm} dismissAction={ok} />);
  await userEvent.click(screen.getByRole("button", { name: "Edit date" }));
  const input = screen.getByLabelText("Test date");
  expect(input).toHaveAttribute("type", "date");
  expect(input).toHaveValue("2026-12-17");
  expect(input.closest("form")).toHaveAttribute("method", "post");
  fireDate(input, "2026-12-18");
  await userEvent.click(screen.getByRole("button", { name: "Save and confirm" }));
  await vi.waitFor(() => expect(confirm).toHaveBeenCalled());
  const fd = confirm.mock.calls[0][1];
  expect(fd.get("testId")).toBe("t1");
  expect(fd.get("testDate")).toBe("2026-12-18");
});

test("a rejected date shows in an alert and keeps the typed date", async () => {
  const failing = vi.fn<Act>(async () => ({ error: "That date has already passed." }));
  render(<CandidateCard candidate={candidate} prompt={PROMPT} confirmAction={failing} dismissAction={ok} />);
  await userEvent.click(screen.getByRole("button", { name: "Edit date" }));
  fireDate(screen.getByLabelText("Test date"), "2026-11-01");
  await userEvent.click(screen.getByRole("button", { name: "Save and confirm" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("That date has already passed.");
  expect(screen.getByLabelText("Test date")).toHaveValue("2026-11-01");
});

test("a failed Dismiss shows its error in an alert", async () => {
  const failing = vi.fn<Act>(async () => ({ error: "That item no longer exists." }));
  render(<CandidateCard candidate={candidate} prompt={PROMPT} confirmAction={ok} dismissAction={failing} />);
  await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("That item no longer exists.");
});

test("Confirm is disabled while its own action is pending", async () => {
  const p = pending();
  render(<CandidateCard candidate={candidate} prompt={PROMPT} confirmAction={p.action} dismissAction={ok} />);
  await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled());
  expect(screen.getByRole("button", { name: "Dismiss" })).toBeEnabled();
  p.release();
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled());
});

test("Dismiss is disabled while its own action is pending", async () => {
  const p = pending();
  render(<CandidateCard candidate={candidate} prompt={PROMPT} confirmAction={ok} dismissAction={p.action} />);
  await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Dismiss" })).toBeDisabled());
  expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled();
  p.release();
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Dismiss" })).toBeEnabled());
});

test("Save and confirm is disabled while the edited confirm is pending", async () => {
  const p = pending();
  render(<CandidateCard candidate={candidate} prompt={PROMPT} confirmAction={p.action} dismissAction={ok} />);
  await userEvent.click(screen.getByRole("button", { name: "Edit date" }));
  await userEvent.click(screen.getByRole("button", { name: "Save and confirm" }));
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Save and confirm" })).toBeDisabled());
  p.release();
});

import { fireEvent } from "@testing-library/react";
function fireDate(el: HTMLElement, value: string) {
  fireEvent.change(el, { target: { value } });
}
