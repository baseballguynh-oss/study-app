import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { Assignment } from "@/lib/planner/types";
import { AssignmentItem } from "./assignment-item";

const a: Assignment = {
  id: "a1",
  title: "Essay",
  dueAt: "2026-12-04T23:30:00.000Z",
  courseLabel: "English",
  completedAt: null,
  source: "manual",
  link: null,
};
const toggle = vi.fn(async () => ({ error: null }));

test("day mode shows a relative day in the student's time zone, with the course", () => {
  render(<ul><AssignmentItem assignment={a} timeZone="America/Los_Angeles" when="day" today="2026-12-05" toggleAction={toggle} /></ul>);
  expect(screen.getByText(/English \u00b7 Due Friday, Dec 4/)).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "Mark done: Essay" })).not.toBeChecked();
});

test("time mode shows the due time in the student's time zone", () => {
  render(<ul><AssignmentItem assignment={a} timeZone="America/Los_Angeles" when="time" today="2026-12-04" toggleAction={toggle} /></ul>);
  expect(screen.getByText(/Due 3:30 PM/)).toBeInTheDocument();
});

test("a completed assignment is checked and struck through", () => {
  render(<ul><AssignmentItem assignment={{ ...a, completedAt: "2026-12-04T10:00:00.000Z" }} timeZone="UTC" when="time" today="2026-12-04" toggleAction={toggle} /></ul>);
  expect(screen.getByRole("checkbox")).toBeChecked();
  expect(screen.getByText("Essay")).toHaveClass("line-through");
});
