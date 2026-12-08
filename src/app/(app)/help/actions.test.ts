import { isRedirectError } from "next/dist/client/components/redirect-error";
import { redirect } from "next/navigation";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { fakeHelpRepo, type FakeHelpRepo } from "@/lib/help/test-fakes";

const U = "user-1";
const calls: string[] = [];
let repo: FakeHelpRepo;
const requireStudent = vi.fn(async () => {
  calls.push("requireStudent");
  return U;
});
vi.mock("@/lib/auth/page-access", () => ({ requireStudent: () => requireStudent() }));
vi.mock("@/lib/help/server", () => ({
  helpRepo: () => {
    calls.push("repo");
    return repo;
  },
}));
// The paywall must never be reached from these actions: fail loudly if anything imports it.
const paywall = vi.fn();
vi.mock("@/lib/paywall/server", () => ({ getPaywallRepo: paywall }));

import { openAssignmentHelp, startTutorChat } from "./actions";

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const target = async (p: Promise<unknown>) => {
  const err = (await p.catch((e: unknown) => e)) as { digest?: string };
  expect(isRedirectError(err)).toBe(true);
  return String(err.digest).split(";")[2];
};

beforeEach(() => {
  calls.length = 0;
  paywall.mockClear();
  requireStudent.mockClear();
  repo = fakeHelpRepo();
});

describe("openAssignmentHelp", () => {
  test("redirects to the thread", async () => {
    const id = repo.addAssignment(U, { title: "Essay" });
    const to = await target(openAssignmentHelp(form({ assignmentId: id, mode: "guide" })));
    const [t] = await repo.listThreads(U, 10);
    expect(to).toBe(`/help/${t.id}`);
    expect(t.mode).toBe("guide");
    expect(calls[0]).toBe("requireStudent");
    const to2 = await target(openAssignmentHelp(form({ assignmentId: id, mode: "answer" })));
    expect(to2).toBe(`/help/${t.id}`);
    expect((await repo.listThreads(U, 10))[0].mode).toBe("answer");
  });

  test("bad mode redirects to dashboard and creates nothing", async () => {
    const id = repo.addAssignment(U, { title: "Essay" });
    for (const mode of ["tutor", "", "GUIDE"]) {
      expect(await target(openAssignmentHelp(form({ assignmentId: id, mode })))).toBe("/dashboard");
    }
    expect(await repo.listThreads(U, 10)).toEqual([]);
  });

  test("a non-uuid assignment id redirects to dashboard without touching the repo", async () => {
    expect(await target(openAssignmentHelp(form({ assignmentId: "nope", mode: "guide" })))).toBe("/dashboard");
    expect(calls).not.toContain("repo");
  });

  test("another user's assignment redirects to dashboard", async () => {
    const id = repo.addAssignment("someone-else", { title: "Essay" });
    expect(await target(openAssignmentHelp(form({ assignmentId: id, mode: "guide" })))).toBe("/dashboard");
    expect(await repo.listThreads(U, 10)).toEqual([]);
    expect(await repo.listThreads("someone-else", 10)).toEqual([]);
  });

  test("never touches the paywall repo", async () => {
    const id = repo.addAssignment(U, { title: "Essay" });
    await target(openAssignmentHelp(form({ assignmentId: id, mode: "guide" })));
    expect(paywall).not.toHaveBeenCalled();
  });

  test("signed out: the requireStudent redirect comes before any repo is created", async () => {
    requireStudent.mockImplementationOnce(async () => redirect("/login"));
    expect(await target(openAssignmentHelp(form({ assignmentId: "x", mode: "guide" })))).toBe("/login");
    expect(calls).not.toContain("repo");
  });
});

describe("startTutorChat", () => {
  test("creates a tutor thread and redirects to it", async () => {
    const to = await target(startTutorChat());
    const [t] = await repo.listThreads(U, 10);
    expect(t.mode).toBe("tutor");
    expect(to).toBe(`/help/${t.id}`);
  });

  test("signed out: no thread is created", async () => {
    requireStudent.mockImplementationOnce(async () => redirect("/login"));
    expect(await target(startTutorChat())).toBe("/login");
    expect(calls).not.toContain("repo");
  });
});
