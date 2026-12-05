import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { CandidateCard } from "./candidate-card";

type State = { error: string | null };
type Act = (prev: State, fd: FormData) => Promise<State>;
const candidate = { id: "t1", title: "Bio quiz", testDate: "2026-12-17" };
const bounds = { min: "2026-12-04", max: "2027-12-04" };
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
  render(<CandidateCard candidate={candidate} {...bounds} prompt={PROMPT} confirmAction={ok} dismissAction={ok} />);
  expect(screen.getByRole("region", { name: PROMPT })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Confirm: Bio quiz" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Edit date: Bio quiz" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Dismiss: Bio quiz" })).toBeInTheDocument();
  expect(screen.queryByLabelText("Test date")).not.toBeInTheDocument();
});

test("button names include the title, truncated to 40 characters", () => {
  const long = { id: "t2", title: "x".repeat(60), testDate: "2026-12-17" };
  render(<CandidateCard candidate={long} {...bounds} prompt={PROMPT} confirmAction={ok} dismissAction={ok} />);
  const t = "x".repeat(40);
  expect(screen.getByRole("button", { name: `Confirm: ${t}` })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: `Edit date: ${t}` })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: `Dismiss: ${t}` })).toBeInTheDocument();
});

test("Edit date points aria-controls at the revealed form and tracks aria-expanded", async () => {
  render(<CandidateCard candidate={candidate} {...bounds} prompt={PROMPT} confirmAction={ok} dismissAction={ok} />);
  const toggle = screen.getByRole("button", { name: "Edit date: Bio quiz" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(toggle).not.toHaveAttribute("aria-controls");
  await userEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  const id = toggle.getAttribute("aria-controls");
  expect(id).toBeTruthy();
  expect(document.getElementById(id as string)).toBe(screen.getByLabelText("Test date").closest("form"));
});

test("the date input is bounded by min and max", async () => {
  render(<CandidateCard candidate={candidate} {...bounds} prompt={PROMPT} confirmAction={ok} dismissAction={ok} />);
  await userEvent.click(screen.getByRole("button", { name: "Edit date: Bio quiz" }));
  expect(screen.getByLabelText("Test date")).toHaveAttribute("min", "2026-12-04");
  expect(screen.getByLabelText("Test date")).toHaveAttribute("max", "2027-12-04");
});

test("Confirm submits only the test id", async () => {
  const confirm = vi.fn<Act>(async () => ({ error: null }));
  render(
    <CandidateCard candidate={candidate} {...bounds} prompt={PROMPT} confirmAction={confirm} dismissAction={ok} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Confirm: Bio quiz" }));
  await vi.waitFor(() => expect(confirm).toHaveBeenCalled());
  const fd = confirm.mock.calls[0][1];
  expect(fd.get("testId")).toBe("t1");
  expect(fd.get("testDate")).toBeNull();
});

test("Dismiss submits the test id to the dismiss action", async () => {
  const dismiss = vi.fn<Act>(async () => ({ error: null }));
  render(
    <CandidateCard candidate={candidate} {...bounds} prompt={PROMPT} confirmAction={ok} dismissAction={dismiss} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Dismiss: Bio quiz" }));
  await vi.waitFor(() => expect(dismiss).toHaveBeenCalled());
  expect(dismiss.mock.calls[0][1].get("testId")).toBe("t1");
});

test("Edit date reveals a date input prefilled with the candidate's date; Save and confirm submits testId and testDate", async () => {
  const confirm = vi.fn<Act>(async () => ({ error: null }));
  render(
    <CandidateCard candidate={candidate} {...bounds} prompt={PROMPT} confirmAction={confirm} dismissAction={ok} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Edit date: Bio quiz" }));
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

test("the date input is required and the form sends mode=edit", async () => {
  const confirm = vi.fn<Act>(async () => ({ error: null }));
  render(
    <CandidateCard candidate={candidate} {...bounds} prompt={PROMPT} confirmAction={confirm} dismissAction={ok} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Edit date: Bio quiz" }));
  expect(screen.getByLabelText("Test date")).toBeRequired();
  fireDate(screen.getByLabelText("Test date"), "2026-12-18");
  await userEvent.click(screen.getByRole("button", { name: "Save and confirm" }));
  await vi.waitFor(() => expect(confirm).toHaveBeenCalled());
  expect(confirm.mock.calls[0][1].get("mode")).toBe("edit");
});

test("a rejected date shows in an alert and keeps the typed date", async () => {
  const failing = vi.fn<Act>(async () => ({
    error: "That date has already passed.",
  }));
  render(
    <CandidateCard candidate={candidate} {...bounds} prompt={PROMPT} confirmAction={failing} dismissAction={ok} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Edit date: Bio quiz" }));
  fireDate(screen.getByLabelText("Test date"), "2026-12-20");
  await userEvent.click(screen.getByRole("button", { name: "Save and confirm" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("That date has already passed.");
  expect(screen.getByLabelText("Test date")).toHaveValue("2026-12-20");
});

test("a failed Dismiss shows its error in an alert", async () => {
  const failing = vi.fn<Act>(async () => ({
    error: "That item no longer exists.",
  }));
  render(
    <CandidateCard candidate={candidate} {...bounds} prompt={PROMPT} confirmAction={ok} dismissAction={failing} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Dismiss: Bio quiz" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("That item no longer exists.");
});

test("Confirm is disabled while its own action is pending", async () => {
  const p = pending();
  render(
    <CandidateCard candidate={candidate} {...bounds} prompt={PROMPT} confirmAction={p.action} dismissAction={ok} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Confirm: Bio quiz" }));
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Confirm: Bio quiz" })).toBeDisabled());
  expect(screen.getByRole("button", { name: "Dismiss: Bio quiz" })).toBeEnabled();
  p.release();
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Confirm: Bio quiz" })).toBeEnabled());
});

test("Dismiss is disabled while its own action is pending", async () => {
  const p = pending();
  render(
    <CandidateCard candidate={candidate} {...bounds} prompt={PROMPT} confirmAction={ok} dismissAction={p.action} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Dismiss: Bio quiz" }));
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Dismiss: Bio quiz" })).toBeDisabled());
  expect(screen.getByRole("button", { name: "Confirm: Bio quiz" })).toBeEnabled();
  p.release();
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Dismiss: Bio quiz" })).toBeEnabled());
});

test("Save and confirm is disabled while the edited confirm is pending", async () => {
  const p = pending();
  render(
    <CandidateCard candidate={candidate} {...bounds} prompt={PROMPT} confirmAction={p.action} dismissAction={ok} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Edit date: Bio quiz" }));
  await userEvent.click(screen.getByRole("button", { name: "Save and confirm" }));
  await vi.waitFor(() => expect(screen.getByRole("button", { name: "Save and confirm" })).toBeDisabled());
  p.release();
});

import { fireEvent } from "@testing-library/react";
function fireDate(el: HTMLElement, value: string) {
  fireEvent.change(el, { target: { value } });
}
