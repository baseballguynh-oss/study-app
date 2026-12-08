import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

vi.mock("@/app/(app)/help/actions", () => ({ openAssignmentHelp: vi.fn() }));

import { HelpButtons } from "./help-buttons";

test("renders both buttons with labelled names", () => {
  render(<HelpButtons assignmentId="a1" title="Essay" />);
  expect(screen.getByText("Need help with this?")).toBeInTheDocument();
  const guide = screen.getByRole("button", { name: "Guide me: Essay" });
  const answer = screen.getByRole("button", { name: "Answer it: Essay" });
  expect(guide).toHaveTextContent("Guide me");
  expect(guide).toHaveAttribute("type", "submit");
  expect(guide).toHaveAttribute("name", "mode");
  expect(guide).toHaveAttribute("value", "guide");
  expect(answer).toHaveTextContent("Answer it");
  expect(answer).toHaveAttribute("value", "answer");
  expect(document.querySelector('input[name="assignmentId"]')).toHaveValue("a1");
});

test("long titles are shortened in the accessible names", () => {
  render(<HelpButtons assignmentId="a1" title={"x".repeat(60)} />);
  expect(screen.getByRole("button", { name: `Guide me: ${"x".repeat(40)}` })).toBeInTheDocument();
});
