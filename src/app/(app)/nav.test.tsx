import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

vi.mock("./dashboard/actions", () => ({ signOut: vi.fn() }));

import { Nav } from "./nav";

test("nav links to each section and offers sign out", () => {
  render(<Nav />);
  const hrefs: Record<string, string> = {
    Dashboard: "/dashboard",
    Decks: "/decks",
    "Tests & assignments": "/planner",
    Classroom: "/settings/classroom",
    Billing: "/settings/billing",
    Help: "/help",
  };
  for (const [name, href] of Object.entries(hrefs)) {
    expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
  }
  expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
});

test("nav order: Dashboard, Decks, Tests & assignments, Help, Classroom, Billing", () => {
  render(<Nav />);
  expect(screen.getAllByRole("link").map((l) => l.textContent)).toEqual([
    "Dashboard",
    "Decks",
    "Tests & assignments",
    "Help",
    "Classroom",
    "Billing",
  ]);
});

test("has Help", () => {
  render(<Nav />);
  expect(screen.getByRole("link", { name: "Help" })).toHaveAttribute("href", "/help");
});
