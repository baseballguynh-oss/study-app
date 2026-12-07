import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import type { Assignment, PlannerTest } from "@/lib/planner/types";

const requireStudent = vi.fn();
vi.mock("@/lib/auth/page-access", () => ({ requireStudent: () => requireStudent() }));

const listTests = vi.fn();
const listAssignments = vi.fn();
const listDecks = vi.fn();
vi.mock("@/lib/planner/server", () => ({ getPlannerRepo: async () => ({ listTests, listAssignments }) }));
vi.mock("@/lib/study/server", () => ({ getStudyRepo: async () => ({ listDecks }) }));
const getStudentProfile = vi.fn();
vi.mock("@/lib/profile/student-profile", () => ({ getStudentProfile: (...a: unknown[]) => getStudentProfile(...a) }));
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServerClient: async () => ({ client: true }) }));
vi.mock("../planner/actions", () => ({
  confirmTestAction: vi.fn(),
  dismissTestAction: vi.fn(),
  toggleAssignmentAction: vi.fn(),
}));
const classroomState = vi.fn();
vi.mock("@/lib/classroom/stale", () => ({ classroomState: (...a: unknown[]) => classroomState(...a) }));
vi.mock("../classroom-auto-sync", () => ({
  ClassroomAutoSync: ({ stale }: { stale: boolean }) => <span data-testid="auto-sync" data-stale={String(stale)} />,
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-04T07:30:00Z")); // Dec 3, 11:30 pm in Los Angeles
  requireStudent.mockReset().mockResolvedValue("user-1");
  listTests.mockReset().mockResolvedValue([]);
  listAssignments.mockReset().mockResolvedValue([]);
  listDecks.mockReset().mockResolvedValue([]);
  getStudentProfile.mockReset().mockResolvedValue({ displayName: "Sam", timeZone: "America/Los_Angeles" });
  classroomState.mockReset().mockResolvedValue({ stale: false, needsReconnect: false });
});

const test_ = (o: Partial<PlannerTest> & { id: string }): PlannerTest => ({
  title: "Bio quiz",
  testDate: "2026-12-10",
  courseLabel: null,
  status: "confirmed",
  source: "manual",
  confidence: null,
  ...o,
});
const asg = (o: Partial<Assignment> & { id: string }): Assignment => ({
  title: "Essay",
  dueAt: "2026-12-10T20:00:00Z",
  courseLabel: null,
  completedAt: null,
  source: "manual",
  link: null,
  ...o,
});

/** Finds the async server component under the page's Suspense so it can be awaited and rendered. */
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

/** Renders the page shell, then the awaited server component in its place (the loading test keeps the shell). */
async function renderPage() {
  const { default: DashboardPage } = await import("./page");
  const shell = DashboardPage();
  const inner = findAsync(shell);
  if (!inner) throw new Error("no async dashboard component found");
  render(<main>{await inner()}</main>);
}

async function renderShell() {
  const { default: DashboardPage } = await import("./page");
  render(<DashboardPage />);
}

test("dashboard shows a loading state while access is checked, without its own nav", async () => {
  requireStudent.mockReturnValue(new Promise(() => {}));
  await renderShell();
  expect(screen.getByText("Loading...")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Billing" })).not.toBeInTheDocument();
  expect(requireStudent).toHaveBeenCalled();
  expect(listTests).not.toHaveBeenCalled();
});

test("with nothing at all it shows the welcome line and the empty state with a planner link", async () => {
  await renderPage();
  expect(await screen.findByText("Nothing due yet. Add a test or assignment to see it here.")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Welcome, Sam" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Go to Tests & assignments" })).toHaveAttribute("href", "/planner");
  expect(requireStudent).toHaveBeenCalled();
  expect(screen.queryByRole("heading", { name: "Overdue" })).not.toBeInTheDocument();
});

test("the profile is read once, for the signed-in student, and a missing name reads as friend", async () => {
  getStudentProfile.mockResolvedValue({ displayName: null, timeZone: "America/Los_Angeles" });
  await renderPage();
  expect(await screen.findByRole("heading", { name: "Welcome, friend" })).toBeInTheDocument();
  expect(getStudentProfile).toHaveBeenCalledTimes(1);
  expect(getStudentProfile).toHaveBeenCalledWith({ client: true }, "user-1");
});

test("reads are scoped by the session user and start a day before today, with a 30 day assignment window that keeps older incomplete work", async () => {
  await renderPage();
  await screen.findByText(/Nothing due yet/);
  expect(listTests).toHaveBeenCalledWith("user-1", { fromDate: "2026-12-02", statuses: ["candidate", "confirmed"] });
  expect(listAssignments).toHaveBeenCalledWith("user-1", {
    dueFrom: "2026-11-04T07:30:00.000Z",
    includeIncompleteBefore: true,
  });
  expect(listDecks).toHaveBeenCalledWith("user-1", new Date("2026-12-04T07:30:00Z"));
});

test("renders sections in order: candidates, overdue, days, cards to review", async () => {
  listTests.mockResolvedValue([
    test_({ id: "c1", status: "candidate", testDate: "2026-12-10", title: "Chem test" }),
    test_({ id: "t1", testDate: "2026-12-03", title: "Bio quiz" }),
  ]);
  listAssignments.mockResolvedValue([
    asg({ id: "late", title: "Old essay", dueAt: "2026-12-01T20:00:00Z" }),
    asg({ id: "a1", title: "Lab report", dueAt: "2026-12-04T05:00:00Z" }),
    asg({ id: "a2", title: "Done thing", dueAt: "2026-12-04T06:00:00Z", completedAt: "2026-12-04T06:30:00Z" }),
  ]);
  listDecks.mockResolvedValue([
    { id: "d1", title: "Cells", dueCount: 4, cardCount: 9, nextDueAt: null },
    { id: "d2", title: "Quiet", dueCount: 0, cardCount: 3, nextDueAt: null },
  ]);
  await renderPage();
  await screen.findByRole("heading", { name: "Is this a test?" });

  const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
  expect(headings).toEqual(["Is this a test?", "Overdue", "Today", "Cards to review"]);
  expect(screen.queryByText(/Nothing due yet/)).not.toBeInTheDocument();

  expect(screen.getByText("Looks like you have a Chem test on Dec 10 — right?")).toBeInTheDocument();
  // Overdue row shows its local due date.
  expect(screen.getByText("Old essay")).toBeInTheDocument();
  expect(screen.getByText(/Tuesday, Dec 1/)).toBeInTheDocument();
  // Today: the test first (marked), then assignments with local times and done checkboxes.
  const today = screen.getByRole("region", { name: "Today" });
  const items = Array.from(today.querySelectorAll("li")).map((li) => li.textContent ?? "");
  expect(items[0]).toContain("Bio quiz");
  expect(items[0]).toContain("Test");
  expect(items[1]).toContain("Lab report");
  expect(items[1]).toContain("9:00 PM");
  expect(screen.getByRole("checkbox", { name: "Mark done: Lab report" })).not.toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Mark done: Done thing" })).toBeChecked();
  expect(screen.getByText("Done thing")).toHaveClass("line-through");
  // Review.
  expect(screen.getByText("Cells")).toBeInTheDocument();
  expect(screen.getByText("4 due")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Review Cells" })).toHaveAttribute("href", "/decks/d1/review");
  expect(screen.queryByText("Quiet")).not.toBeInTheDocument();
});

test("the Classroom auto-sync gets the server-computed stale flag for the signed-in student", async () => {
  classroomState.mockResolvedValue({ stale: true, needsReconnect: false });
  await renderPage();
  expect(await screen.findByTestId("auto-sync")).toHaveAttribute("data-stale", "true");
  expect(classroomState).toHaveBeenCalledWith("user-1", new Date("2026-12-04T07:30:00Z"));
  expect(classroomState).toHaveBeenCalledTimes(1);
});

const RECONNECT_NOTICE = "Your Google Classroom connection stopped working. Reconnect to keep your classes up to date.";

test("a connection that needs reconnecting shows the notice with a Reconnect link to the Classroom settings", async () => {
  classroomState.mockResolvedValue({ stale: false, needsReconnect: true });
  await renderPage();
  expect(await screen.findByText(RECONNECT_NOTICE)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Reconnect" })).toHaveAttribute("href", "/settings/classroom");
  expect(screen.getByTestId("auto-sync")).toHaveAttribute("data-stale", "false");
});

test("no reconnect notice when the connection is fine", async () => {
  classroomState.mockResolvedValue({ stale: true, needsReconnect: false });
  await renderPage();
  await screen.findByTestId("auto-sync");
  expect(screen.queryByText(RECONNECT_NOTICE)).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Reconnect" })).not.toBeInTheDocument();
});

test("the auto-sync is told the connection is fresh when it is", async () => {
  await renderPage();
  expect(await screen.findByTestId("auto-sync")).toHaveAttribute("data-stale", "false");
});

test("the stale check waits for the access gate", async () => {
  requireStudent.mockReturnValue(new Promise(() => {}));
  await renderShell();
  expect(classroomState).not.toHaveBeenCalled();
});
