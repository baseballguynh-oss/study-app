import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({
  getUserAccess: () => new Promise(() => {}),
  createSupabaseServerClient: vi.fn(),
}));
vi.mock("./actions", () => ({ signOut: vi.fn() }));

test("dashboard links to billing settings", async () => {
  const { default: DashboardPage } = await import("./page");
  render(<DashboardPage />);
  expect(screen.getByRole("link", { name: "Billing" })).toHaveAttribute("href", "/settings/billing");
});
