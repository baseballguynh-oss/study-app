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
    Billing: "/settings/billing",
  };
  for (const [name, href] of Object.entries(hrefs)) {
    expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
  }
  expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
});
