import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import type { Assignment } from "@/lib/planner/types";
vi.mock("@/app/(app)/help/actions", () => ({ openAssignmentHelp: vi.fn() }));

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

const synced: Assignment = { ...a, source: "classroom", link: "https://classroom.google.com/c/abc/a/def/details" };

test("a Classroom assignment shows the From Classroom badge and an Open in Classroom link in a new tab", () => {
  render(<ul><AssignmentItem assignment={synced} timeZone="UTC" when="time" today="2026-12-04" toggleAction={toggle} /></ul>);
  expect(screen.getByText("From Classroom")).toBeInTheDocument();
  const link = screen.getByRole("link", { name: /Open in Classroom/ });
  expect(link).toHaveAttribute("href", "https://classroom.google.com/c/abc/a/def/details");
  expect(link).toHaveAttribute("target", "_blank");
  expect(link).toHaveAttribute("rel", "noopener noreferrer");
});

test("a Classroom assignment without a link shows the badge but no link", () => {
  render(<ul><AssignmentItem assignment={{ ...synced, link: null }} timeZone="UTC" when="time" today="2026-12-04" toggleAction={toggle} /></ul>);
  expect(screen.getByText("From Classroom")).toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});

test("a manual assignment has no badge and no link", () => {
  render(<ul><AssignmentItem assignment={a} timeZone="UTC" when="time" today="2026-12-04" toggleAction={toggle} /></ul>);
  expect(screen.queryByText("From Classroom")).not.toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});

test("an incomplete assignment offers help buttons; a completed one does not", () => {
  const { unmount } = render(<ul><AssignmentItem assignment={a} timeZone="UTC" when="time" today="2026-12-04" toggleAction={toggle} /></ul>);
  expect(screen.getByRole("button", { name: "Guide me: Essay" })).toBeInTheDocument();
  unmount();
  render(<ul><AssignmentItem assignment={{ ...a, completedAt: "2026-12-04T10:00:00.000Z" }} timeZone="UTC" when="time" today="2026-12-04" toggleAction={toggle} /></ul>);
  expect(screen.queryByText("Need help with this?")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Guide me|Answer it/ })).not.toBeInTheDocument();
});

test("completed assignments have no help buttons", () => {
  render(<ul><AssignmentItem assignment={{ ...a, completedAt: "2026-12-04T10:00:00.000Z" }} timeZone="UTC" when="time" today="2026-12-04" toggleAction={toggle} /></ul>);
  expect(screen.queryByRole("button", { name: /Guide me/ })).not.toBeInTheDocument();
});
