import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import AppError from "./error";

test("shows a friendly message, re-fetches with retry on click, and hides the error message", async () => {
  const retry = vi.fn();
  render(<AppError error={new Error("secret db detail")} retry={retry} />);
  expect(screen.getByText("Something went wrong loading this page. Please try again in a minute.")).toBeInTheDocument();
  expect(screen.queryByText(/secret db detail/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(retry).toHaveBeenCalledTimes(1);
});
