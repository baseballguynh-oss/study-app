import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import type { FormAction } from "@/lib/actions/form-state";
vi.mock("@/app/(app)/help/actions", () => ({ openAssignmentHelp: vi.fn() }));

import { AddAssignmentForm, AddTestForm, AssignmentRow, TestRow } from "./planner-forms";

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

const HIDE_CONFIRM = "Hide this assignment? It won't come back when Classroom syncs.";
const classroomRow = (deleteAction: FormAction = ok, link: string | null = "https://classroom.google.com/c/abc/a/def/details") => (
  <ul>
    <AssignmentRow
      assignment={{ id: "a9", title: "Lab report", courseLabel: "Chemistry", completed: false, source: "classroom", link }}
      dueDate="2026-12-05"
      dueTime="23:59"
      whenText="Tomorrow at 11:59 PM"
      toggleAction={ok}
      editAction={ok}
      deleteAction={deleteAction}
    />
  </ul>
);

test("a Classroom assignment row shows the badge, the link, Hide and no Edit", () => {
  render(classroomRow());
  expect(screen.getByText("From Classroom")).toBeInTheDocument();
  const link = screen.getByRole("link", { name: /Open in Classroom/ });
  expect(link).toHaveAttribute("href", "https://classroom.google.com/c/abc/a/def/details");
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
  expect(screen.getByRole("button", { name: "Hide assignment: Lab report" })).toHaveTextContent("Hide");
  expect(screen.queryByRole("button", { name: /Delete/ })).not.toBeInTheDocument();
  expect(screen.queryByText("Edit")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "Mark done: Lab report" })).toBeInTheDocument();
});

test("a Classroom assignment row without a link shows no link", () => {
  render(classroomRow(ok, null));
  expect(screen.getByText("From Classroom")).toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});

test("Hide asks for confirmation and does nothing when declined", async () => {
  const action = vi.fn(async () => ({ error: null }));
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(classroomRow(action));
  await userEvent.click(screen.getByRole("button", { name: "Hide assignment: Lab report" }));
  expect(confirm).toHaveBeenCalledWith(HIDE_CONFIRM);
  expect(action).not.toHaveBeenCalled();
  confirm.mockRestore();
});

test("Hide, once confirmed, sends the assignment id to the remove action", async () => {
  const action = vi.fn<FormAction>(async () => ({ error: null }));
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  render(classroomRow(action));
  await userEvent.click(screen.getByRole("button", { name: "Hide assignment: Lab report" }));
  await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
  expect(action.mock.calls[0][1].get("assignmentId")).toBe("a9");
  confirm.mockRestore();
});

test("a manual assignment row is unchanged: Edit and Delete, no badge, no link, no confirm", async () => {
  const action = vi.fn(async () => ({ error: null }));
  const confirm = vi.spyOn(window, "confirm");
  render(
    <ul>
      <AssignmentRow
        assignment={{ id: "a1", title: "Essay", courseLabel: null, completed: false, source: "manual", link: null }}
        dueDate="2026-12-05"
        dueTime="23:59"
        whenText="Tomorrow at 11:59 PM"
        toggleAction={ok}
        editAction={ok}
        deleteAction={action}
      />
    </ul>,
  );
  expect(screen.getByText("Edit")).toBeInTheDocument();
  expect(screen.queryByText("From Classroom")).not.toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Delete assignment: Essay" }));
  await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
  expect(confirm).not.toHaveBeenCalled();
  confirm.mockRestore();
});

test("a detected test row offers Dismiss in place of Delete", async () => {
  const action = vi.fn<FormAction>(async () => ({ error: null }));
  render(
    <ul>
      <TestRow
        {...bounds}
        test={{ id: "t7", title: "Unit 3 test", testDate: "2026-12-10", courseLabel: null, source: "detected" }}
        dayText="Thursday, Dec 10"
        editAction={ok}
        deleteAction={action}
      />
    </ul>,
  );
  expect(screen.queryByRole("button", { name: /Delete/ })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Dismiss test: Unit 3 test" }));
  await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
  expect(action.mock.calls[0][1].get("testId")).toBe("t7");
  expect(screen.getByRole("button", { name: "Dismiss test: Unit 3 test" })).toHaveTextContent("Dismiss");
});

const helpRow = (completed: boolean) => (
  <ul>
    <AssignmentRow
      assignment={{ id: "a1", title: "Essay", courseLabel: null, completed }}
      dueDate="2026-12-05"
      dueTime="23:59"
      whenText="Tomorrow at 11:59 PM"
      toggleAction={ok}
      editAction={ok}
      deleteAction={ok}
    />
  </ul>
);

test("an incomplete assignment row has both labelled help buttons", () => {
  render(helpRow(false));
  expect(screen.getByText("Need help with this?")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Guide me: Essay" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Answer it: Essay" })).toBeInTheDocument();
});

test("a completed assignment row has no help buttons", () => {
  render(helpRow(true));
  expect(screen.queryByText("Need help with this?")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Guide me|Answer it/ })).not.toBeInTheDocument();
});
