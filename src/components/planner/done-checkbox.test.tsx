import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { DoneCheckbox } from "./done-checkbox";

type A = (prev: { error: string | null }, fd: FormData) => Promise<{ error: string | null }>;

test("the done checkbox submits done=true when not completed and done=false when completed, with the assignment id", async () => {
  const toggle = vi.fn<A>(async () => ({ error: null }));
  const { rerender } = render(<DoneCheckbox assignmentId="a1" completed={false} title="Essay" action={toggle} />);
  await userEvent.click(screen.getByRole("checkbox", { name: "Mark done: Essay" }));
  await vi.waitFor(() => expect(toggle).toHaveBeenCalledTimes(1));
  expect(toggle.mock.calls[0][1].get("done")).toBe("true");
  expect(toggle.mock.calls[0][1].get("assignmentId")).toBe("a1");

  rerender(<DoneCheckbox assignmentId="a1" completed={true} title="Essay" action={toggle} />);
  await userEvent.click(screen.getByRole("checkbox", { name: "Mark done: Essay" }));
  await vi.waitFor(() => expect(toggle).toHaveBeenCalledTimes(2));
  expect(toggle.mock.calls[1][1].get("done")).toBe("false");
  expect(toggle.mock.calls[1][1].get("assignmentId")).toBe("a1");
});

test("while the toggle is pending the checkbox keeps focus, is aria-disabled and ignores further clicks", async () => {
  let release: () => void = () => {};
  const toggle = vi.fn<A>(
    () =>
      new Promise<{ error: string | null }>((resolve) => {
        release = () => resolve({ error: null });
      }),
  );
  render(<DoneCheckbox assignmentId="a1" completed={false} title="Essay" action={toggle} />);
  const box = screen.getByRole("checkbox", { name: "Mark done: Essay" });
  await userEvent.click(box);
  await vi.waitFor(() => expect(box).toHaveAttribute("aria-disabled", "true"));
  expect(box).not.toBeDisabled();
  expect(box).toHaveFocus();
  await userEvent.click(box);
  expect(toggle).toHaveBeenCalledTimes(1);
  release();
  await vi.waitFor(() => expect(box).toHaveAttribute("aria-disabled", "false"));
});

test("a toggle error shows in an alert under the checkbox, not beside it", async () => {
  const toggle = vi.fn<A>(async () => ({ error: "That item no longer exists." }));
  render(<DoneCheckbox assignmentId="a1" completed={false} title="Essay" action={toggle} />);
  await userEvent.click(screen.getByRole("checkbox", { name: "Mark done: Essay" }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("That item no longer exists.");
  const box = screen.getByRole("checkbox");
  expect(box.closest("form")?.nextElementSibling).toBe(alert);
});

test("the checkbox name uses at most 40 code points of the title", () => {
  const toggle = vi.fn<A>(async () => ({ error: null }));
  render(<DoneCheckbox assignmentId="a1" completed={false} title={"x".repeat(60)} action={toggle} />);
  expect(screen.getByRole("checkbox", { name: `Mark done: ${"x".repeat(40)}` })).toBeInTheDocument();
});
