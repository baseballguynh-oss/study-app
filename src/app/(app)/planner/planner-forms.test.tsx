import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { AddAssignmentForm, AddTestForm, AssignmentRow, DoneCheckbox, TestRow } from "./planner-forms";

const bounds = { min: "2026-12-04", max: "2027-12-04" };
const failing = vi.fn(async () => ({ error: "That date has already passed." }));
const ok = vi.fn(async () => ({ error: null }));

test("the Add test form has Title, Date, Course and the submit button", () => {
  render(<AddTestForm {...bounds} action={ok} />);
  expect(screen.getByLabelText("Title")).toBeInTheDocument();
  expect(screen.getByLabelText("Date")).toHaveAttribute("type", "date");
  expect(screen.getByLabelText(/Course/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Add test" })).toBeInTheDocument();
});

test("the test date inputs are bounded by min and max", () => {
  const { unmount } = render(<AddTestForm {...bounds} action={ok} />);
  expect(screen.getByLabelText("Date")).toHaveAttribute("min", "2026-12-04");
  expect(screen.getByLabelText("Date")).toHaveAttribute("max", "2027-12-04");
  unmount();
  render(
    <ul>
      <TestRow
        {...bounds}
        test={{ id: "t1", title: "Bio midterm", testDate: "2026-12-10", courseLabel: null }}
        dayText="Thursday, Dec 10"
        editAction={ok}
        deleteAction={ok}
      />
    </ul>,
  );
  expect(screen.getByLabelText("Date")).toHaveAttribute("min", "2026-12-04");
  expect(screen.getByLabelText("Date")).toHaveAttribute("max", "2027-12-04");
});

test("the Add assignment form has Title, Due date, Due time, Course and the hint", () => {
  render(<AddAssignmentForm action={ok} />);
  expect(screen.getByLabelText("Title")).toBeInTheDocument();
  expect(screen.getByLabelText("Due date")).toHaveAttribute("type", "date");
  expect(screen.getByLabelText(/Due time/)).toHaveAttribute("type", "time");
  expect(screen.getByLabelText(/Course/)).toBeInTheDocument();
  expect(screen.getByText("No time? We'll use 11:59 PM.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Add assignment" })).toBeInTheDocument();
});

test("a DATE_IN_PAST error shows in an alert and keeps what was typed", async () => {
  render(<AddTestForm {...bounds} action={failing} />);
  await userEvent.type(screen.getByLabelText("Title"), "Bio midterm");
  await userEvent.click(screen.getByRole("button", { name: "Add test" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("That date has already passed.");
  expect(screen.getByLabelText("Title")).toHaveValue("Bio midterm");
});

test("a test row shows its title, course and day, with named Edit and Delete buttons", () => {
  render(
    <ul>
      <TestRow
        {...bounds}
        test={{ id: "t1", title: "Bio midterm", testDate: "2026-12-10", courseLabel: "Biology" }}
        dayText="Thursday, Dec 10"
        editAction={ok}
        deleteAction={ok}
      />
    </ul>,
  );
  expect(screen.getByText("Bio midterm")).toBeInTheDocument();
  expect(screen.getByText(/Biology/)).toBeInTheDocument();
  expect(screen.getByText("Thursday, Dec 10")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Delete test: Bio midterm" })).toBeInTheDocument();
  expect(screen.getByLabelText("Date")).toHaveValue("2026-12-10");
});

test("an assignment row prefills date and time, and the checkbox is named after the title", () => {
  render(
    <ul>
      <AssignmentRow
        assignment={{ id: "a1", title: "Essay", courseLabel: null, completed: true }}
        dueDate="2026-12-05"
        dueTime="23:59"
        whenText="Tomorrow at 11:59 PM"
        toggleAction={ok}
        editAction={ok}
        deleteAction={ok}
      />
    </ul>,
  );
  expect(screen.getByLabelText("Due date")).toHaveValue("2026-12-05");
  expect(screen.getByLabelText(/Due time/)).toHaveValue("23:59");
  expect(screen.getByRole("checkbox", { name: "Mark done: Essay" })).toBeChecked();
  expect(screen.getByRole("button", { name: "Delete assignment: Essay" })).toBeInTheDocument();
  expect(screen.getByText("Essay")).toHaveClass("line-through");
});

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

test("a rejected test edit keeps the typed value and shows the alert", async () => {
  render(
    <ul>
      <TestRow
        {...bounds}
        test={{ id: "t1", title: "Bio midterm", testDate: "2026-12-10", courseLabel: null }}
        dayText="Thursday, Dec 10"
        editAction={failing}
        deleteAction={ok}
      />
    </ul>,
  );
  const title = screen.getByLabelText("Title");
  await userEvent.clear(title);
  await userEvent.type(title, "Bio final");
  await userEvent.click(screen.getByRole("button", { name: "Save test" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("That date has already passed.");
  expect(screen.getByLabelText("Title")).toHaveValue("Bio final");
});
