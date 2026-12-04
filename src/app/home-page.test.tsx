import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

vi.mock("next/font/google", () => ({ Geist: () => ({ variable: "sans" }), Geist_Mono: () => ({ variable: "mono" }) }));
import { metadata } from "./layout";
import HomePage from "./page";

test("home page links to /login to get started and to sign in", () => {
  render(<HomePage />);
  expect(screen.getByRole("link", { name: "Get started" })).toHaveAttribute("href", "/login");
  expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  expect(screen.getByText(/\$9\.99/)).toBeTruthy();
});

test("site metadata is the app's, not create-next-app's", () => {
  expect(metadata.title).toBe("Study App");
  expect(String(metadata.description)).not.toMatch(/create next app/i);
});
