import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

vi.mock("@/lib/auth/page-access", () => ({ requireStudent: () => new Promise(() => {}) }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: vi.fn() }));

test("dashboard shows a loading state while access is checked, without its own nav", async () => {
  const { default: DashboardPage } = await import("./page");
  render(<DashboardPage />);
  expect(screen.getByText("Loading...")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Billing" })).not.toBeInTheDocument();
});
