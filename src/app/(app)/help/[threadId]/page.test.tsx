import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import type { ChatThreadProps } from "@/components/help/chat-thread";
import { fakeHelpRepo, type FakeHelpRepo } from "@/lib/help/test-fakes";

const U = "user-1";
let repo: FakeHelpRepo;
let configured = true;
const requireStudent = vi.fn();
vi.mock("@/lib/auth/page-access", () => ({ requireStudent: () => requireStudent() }));
vi.mock("@/lib/help/server", () => ({ helpRepo: () => repo }));
vi.mock("@/lib/help/config", () => ({ helpConfig: () => (configured ? { apiKey: "k", model: "m" } : null) }));
const notFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
vi.mock("next/navigation", () => ({ notFound: () => notFound() }));
let seen: ChatThreadProps | undefined;
vi.mock("@/components/help/chat-thread", () => ({
  ChatThread: (p: ChatThreadProps) => {
    seen = p;
    return <p>chat for {p.title}</p>;
  },
}));

beforeEach(() => {
  repo = fakeHelpRepo();
  configured = true;
  seen = undefined;
  notFound.mockClear();
  requireStudent.mockReset().mockResolvedValue(U);
});

function findAsync(node: ReactNode): ReactElement<object> | null {
  if (!isValidElement(node)) return null;
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (typeof el.type === "function" && el.type.constructor.name === "AsyncFunction") return el;
  for (const child of Children.toArray(el.props.children)) {
    const found = findAsync(child);
    if (found) return found;
  }
  return null;
}

async function renderPage(threadId: string) {
  const { default: ThreadPage } = await import("./page");
  const shell = ThreadPage({ params: Promise.resolve({ threadId }) });
  const inner = findAsync(shell);
  if (!inner) throw new Error("no async thread component found");
  const run = inner.type as (p: object) => Promise<ReactNode>;
  render(<main>{await run(inner.props)}</main>);
}

test("renders the chat with the thread's messages, file count and AI state", async () => {
  const a = repo.addAssignment(U, { title: "Essay", body: "Write 500 words." });
  const t = (await repo.openAssignmentThread(U, a, "answer"))!;
  await repo.saveExchange(U, t.id, { content: "Q" }, { content: "A", incomplete: true });
  await repo.addAttachment(U, t.id, { id: "00000000-0000-4000-8000-000000000f01", mediaType: "image/png", storagePath: "p", sizeBytes: 1 });
  configured = false;
  await renderPage(t.id);
  expect(requireStudent).toHaveBeenCalled();
  expect(screen.getByText("chat for Essay")).toBeInTheDocument();
  expect(seen).toMatchObject({ threadId: t.id, mode: "answer", title: "Essay", attachmentCount: 1, needsFile: false, aiReady: false });
  expect(seen?.initialMessages.map((m) => [m.role, m.content, m.incomplete])).toEqual([
    ["user", "Q", false],
    ["assistant", "A", true],
  ]);
});

test("needsFile: an assignment with no body and no materials", async () => {
  const t = (await repo.openAssignmentThread(U, repo.addAssignment(U, { title: "Worksheet" }), "guide"))!;
  await renderPage(t.id);
  expect(seen).toMatchObject({ needsFile: true, aiReady: true });
});

test("needsFile: an empty body with Classroom materials (which the model cannot open)", async () => {
  const a = repo.addAssignment(U, { title: "Worksheet", body: "  \n", materials: [{ title: "Sheet.pdf", link: null }] });
  const t = (await repo.openAssignmentThread(U, a, "guide"))!;
  await renderPage(t.id);
  expect(seen?.needsFile).toBe(true);
});

test("needsFile false when the assignment has a body, with or without materials", async () => {
  const a = repo.addAssignment(U, { title: "Worksheet", body: "Do 1-10.", materials: [{ title: "Sheet.pdf", link: null }] });
  const t = (await repo.openAssignmentThread(U, a, "answer"))!;
  await renderPage(t.id);
  expect(seen?.needsFile).toBe(false);
});

test("needsFile when the assignment is gone", async () => {
  const a = repo.addAssignment(U, { title: "Old", body: "Do it" });
  const t = (await repo.openAssignmentThread(U, a, "guide"))!;
  repo.deleteAssignment(a);
  await renderPage(t.id);
  expect(seen?.needsFile).toBe(true);
});

test("tutor threads never need a file", async () => {
  const t = await repo.createTutorThread(U);
  await renderPage(t.id);
  expect(seen).toMatchObject({ mode: "tutor", title: "Tutor chat", needsFile: false });
});

test("a non-UUID id is not found without a lookup", async () => {
  const getThread = vi.spyOn(repo, "getThread");
  await expect(renderPage("not-a-uuid")).rejects.toThrow("NEXT_NOT_FOUND");
  expect(notFound).toHaveBeenCalled();
  expect(getThread).not.toHaveBeenCalled();
});

test("an unknown thread is not found", async () => {
  await expect(renderPage("00000000-0000-4000-9000-000000000999")).rejects.toThrow("NEXT_NOT_FOUND");
  expect(notFound).toHaveBeenCalled();
});

test("another student's thread is not found", async () => {
  const t = await repo.createTutorThread("someone-else");
  await expect(renderPage(t.id)).rejects.toThrow("NEXT_NOT_FOUND");
});
