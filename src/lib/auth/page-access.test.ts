import { expect, test, vi } from "vitest";
import type { UserAccess } from "@/lib/auth/access";

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error("REDIRECT:" + path);
  },
}));

import { requireStudent } from "./page-access";

const as = (a: UserAccess) => ({ getAccess: async () => a });

test("returns the user id when signed in and onboarded", async () => {
  await expect(requireStudent(as({ kind: "ok", userId: "u1" }))).resolves.toBe("u1");
});

test("redirects signed-out visitors to /login", async () => {
  await expect(requireStudent(as({ kind: "signed_out" }))).rejects.toThrow("REDIRECT:/login");
});

test("redirects not-onboarded users to /onboarding", async () => {
  await expect(requireStudent(as({ kind: "not_onboarded", userId: "u1" }))).rejects.toThrow("REDIRECT:/onboarding");
});

test("lets an outage throw instead of redirecting", async () => {
  const getAccess = async () => {
    throw new Error("auth down");
  };
  await expect(requireStudent({ getAccess })).rejects.toThrow("auth down");
});
