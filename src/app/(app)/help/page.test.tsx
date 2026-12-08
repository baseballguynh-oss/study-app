import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { fakeHelpRepo, type FakeHelpRepo } from "@/lib/help/test-fakes";

const U = "user-1";
let repo: FakeHelpRepo;
const requireStudent = vi.fn();
vi.mock("@/lib/auth/page-access", () => ({ requireStudent: () => requireStudent() }));
vi.mock("@/lib/help/server", () => ({ helpRepo: () => repo }));
const getStudentProfile = vi.fn();
vi.mock("@/lib/profile/student-profile", () => ({ getStudentProfile: (...a: unknown[]) => getStudentProfile(...a) }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ client: true }) }));
vi.mock("./actions", () => ({ startTutorChat: vi.fn(), openAssignmentHelp: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-07T20:00:00Z"));
  repo = fakeHelpRepo();
  requireStudent.mockReset().mockResolvedValue(U);
  getStudentProfile.mockReset().mockResolvedValue({ displayName: null, timeZone: "America/Los_Angeles" });
});

function findAsync(node: ReactNode): (() => Promise<ReactNode>) | null {
  if (!isValidElement(node)) return null;
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (typeof el.type === "function" && el.type.constructor.name === "AsyncFunction") {
    return el.type as () => Promise<ReactNode>;
  }
  for (const child of Children.toArray(el.props.children)) {
    const found = findAsync(child);
    if (found) return found;
  }
  return null;
}

async function renderPage() {
  const { default: HelpPage } = await import("./page");
  const shell = HelpPage();
  const inner = findAsync(shell);
  if (!inner) throw new Error("no async help component found");
  render(<main>{await inner()}</main>);
}

test("empty state, heading and the New tutor chat button", async () => {
  await renderPage();
  expect(screen.getByRole("heading", { level: 1, name: "Help" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "New tutor chat" })).toBeInTheDocument();
  expect(screen.getByText("No help chats yet. Open one from an assignment, or start a tutor chat.")).toBeInTheDocument();
  expect(screen.queryByRole("list")).not.toBeInTheDocument();
});

test("lists threads newest first with title, mode label, relative day and link", async () => {
  const a = repo.addAssignment(U, { title: "Essay" });
  const g = (await repo.openAssignmentThread(U, a, "guide"))!;
  const b = repo.addAssignment(U, { title: "Worksheet" });
  const ans = (await repo.openAssignmentThread(U, b, "answer"))!;
  const tutor = await repo.createTutorThread(U);
  await renderPage();
  const items = within(screen.getByRole("list")).getAllByRole("listitem");
  expect(items).toHaveLength(3);
  expect(items[0]).toHaveTextContent("Tutor chat");
  expect(items[0]).toHaveTextContent("Tutor");
  expect(within(items[0]).getByRole("link")).toHaveAttribute("href", `/help/${tutor.id}`);
  expect(items[1]).toHaveTextContent("Worksheet");
  expect(items[1]).toHaveTextContent("Answer it");
  expect(within(items[1]).getByRole("link")).toHaveAttribute("href", `/help/${ans.id}`);
  expect(items[2]).toHaveTextContent("Essay");
  expect(items[2]).toHaveTextContent("Guide me");
  expect(within(items[2]).getByRole("link")).toHaveAttribute("href", `/help/${g.id}`);
  // Fake clock is Dec 7, 2026 noon UTC = 4 am Pacific, the same day as "today".
  expect(items[0]).toHaveTextContent("Today");
});

test("only this student's threads are listed", async () => {
  await repo.createTutorThread("someone-else");
  await renderPage();
  expect(screen.getByText(/No help chats yet/)).toBeInTheDocument();
});
