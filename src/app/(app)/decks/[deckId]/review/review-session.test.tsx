import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import type { Card } from "@/lib/study/types";

const toast = vi.fn();
vi.mock("sonner", () => ({ toast: (...a: unknown[]) => toast(...a) }));

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { ReviewSession, ReviewSessionWithRefresh } from "./review-session";

const mk = (n: number, reps = 0): Card => ({
  id: `c${n}`,
  deckId: "d1",
  front: `front ${n}`,
  back: `back ${n}`,
  due: "2026-12-01T00:00:00Z",
  stability: 0,
  difficulty: 0,
  scheduledDays: 0,
  learningSteps: 0,
  reps,
  lapses: 0,
  state: 0,
  lastReview: null,
});

function setup(over: Partial<React.ComponentProps<typeof ReviewSession>> = {}) {
  const grade = vi.fn<(i: { cardId: string; expectedReps: number; grade: 1 | 2 | 3 | 4 }) => Promise<"recorded">>(async () => "recorded");
  const onBatchDone = vi.fn();
  const props = {
    deckId: "d1",
    deckTitle: "Spanish",
    cards: [mk(1, 3), mk(2)],
    nextDueAt: null,
    timeZone: "UTC",
    grade,
    onBatchDone,
    ...over,
  };
  const view = render(<ReviewSession {...props} />);
  return { grade, onBatchDone, view, props };
}

beforeEach(() => toast.mockClear());

test("shows the front, reveals the back, then grades", async () => {
  const { grade } = setup();
  expect(screen.getByText("front 1")).toBeInTheDocument();
  expect(screen.getByText("Card 1 of 2")).toBeInTheDocument();
  for (const n of ["Again", "Hard", "Good", "Easy"]) {
    expect(screen.queryByRole("button", { name: n })).not.toBeInTheDocument();
  }
  await userEvent.click(screen.getByRole("button", { name: "Show answer" }));
  expect(screen.getByText("back 1")).toBeInTheDocument();
  for (const n of ["Again", "Hard", "Good", "Easy"]) {
    expect(screen.getByRole("button", { name: n })).toBeInTheDocument();
  }
  await userEvent.click(screen.getByRole("button", { name: "Good" }));
  expect(grade).toHaveBeenCalledWith({ cardId: "c1", expectedReps: 3, grade: 3 });
  expect(await screen.findByText("front 2")).toBeInTheDocument();
  expect(screen.queryByText("back 2")).not.toBeInTheDocument();
});

test("buttons are disabled while a grade is in flight", async () => {
  let release: (v: "recorded") => void = () => {};
  const grade = vi.fn(() => new Promise<"recorded">((r) => (release = r)));
  setup({ grade });
  await userEvent.click(screen.getByRole("button", { name: "Show answer" }));
  const good = screen.getByRole("button", { name: "Good" });
  await userEvent.dblClick(good);
  expect(grade).toHaveBeenCalledTimes(1);
  for (const n of ["Again", "Hard", "Good", "Easy"]) {
    expect(screen.getByRole("button", { name: n })).toBeDisabled();
  }
  await userEvent.keyboard("1");
  expect(grade).toHaveBeenCalledTimes(1);
  await act(async () => release("recorded"));
  expect(await screen.findByText("front 2")).toBeInTheDocument();
});

test("keyboard: space reveals, 1-4 grade", async () => {
  const { grade } = setup();
  await userEvent.keyboard("1");
  expect(grade).not.toHaveBeenCalled();
  await userEvent.keyboard(" ");
  expect(screen.getByText("back 1")).toBeInTheDocument();
  await userEvent.keyboard("4");
  expect(grade).toHaveBeenCalledWith({ cardId: "c1", expectedReps: 3, grade: 4 });
});

test("keyboard is ignored with a modifier held", async () => {
  const { grade } = setup();
  await userEvent.keyboard("{Control>} {/Control}");
  expect(screen.queryByText("back 1")).not.toBeInTheDocument();
  expect(grade).not.toHaveBeenCalled();
});

test("stale moves on with a toast", async () => {
  const grade = vi.fn(async () => "stale" as const);
  setup({ grade });
  await userEvent.click(screen.getByRole("button", { name: "Show answer" }));
  await userEvent.click(screen.getByRole("button", { name: "Easy" }));
  expect(await screen.findByText("front 2")).toBeInTheDocument();
  expect(toast).toHaveBeenCalledWith("This card was already reviewed in another tab.");
});

test("not_found moves on silently", async () => {
  const grade = vi.fn(async () => "not_found" as const);
  setup({ grade });
  await userEvent.click(screen.getByRole("button", { name: "Show answer" }));
  await userEvent.click(screen.getByRole("button", { name: "Easy" }));
  expect(await screen.findByText("front 2")).toBeInTheDocument();
  expect(toast).not.toHaveBeenCalled();
});

test("a thrown grade keeps the card, re-enables buttons and toasts", async () => {
  const grade = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue("recorded");
  setup({ grade });
  await userEvent.click(screen.getByRole("button", { name: "Show answer" }));
  await userEvent.click(screen.getByRole("button", { name: "Good" }));
  expect(toast).toHaveBeenCalledWith("Couldn't save that grade. Please try again.");
  expect(screen.getByText("front 1")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Good" })).toBeEnabled();
});

test("finishing the batch asks for more", async () => {
  const { onBatchDone } = setup({ cards: [mk(1)] });
  await userEvent.click(screen.getByRole("button", { name: "Show answer" }));
  await userEvent.click(screen.getByRole("button", { name: "Good" }));
  expect(onBatchDone).toHaveBeenCalledTimes(1);
});

const wrapperBase = {
  deckId: "d1",
  deckTitle: "Spanish",
  nextDueAt: null,
  timeZone: "UTC",
  grade: vi.fn(async () => "recorded" as const),
};

async function gradeFirstCard() {
  await userEvent.click(screen.getByRole("button", { name: "Show answer" }));
  await userEvent.click(screen.getByRole("button", { name: "Good" }));
  expect(await screen.findByText("front 2")).toBeInTheDocument();
}

test("a new batch of different cards restarts from the first card", async () => {
  const view = render(<ReviewSessionWithRefresh {...wrapperBase} cards={[mk(1), mk(2)]} />);
  await gradeFirstCard();
  view.rerender(<ReviewSessionWithRefresh {...wrapperBase} cards={[mk(5), mk(6)]} />);
  expect(screen.getByText("front 5")).toBeInTheDocument();
});

test("a refresh returning the same ids with new reps still restarts the batch", async () => {
  const view = render(<ReviewSessionWithRefresh {...wrapperBase} cards={[mk(1), mk(2)]} />);
  await gradeFirstCard();
  view.rerender(<ReviewSessionWithRefresh {...wrapperBase} cards={[mk(1, 1), mk(2, 1)]} />);
  expect(screen.getByText("front 1")).toBeInTheDocument();
});

test("empty state with a next due date", () => {
  setup({ cards: [], nextDueAt: "2026-12-05T15:00:00Z", timeZone: "America/Chicago" });
  expect(screen.getByText("All caught up! Next card is due Saturday, Dec 5 at 9:00 AM.")).toBeInTheDocument();
});

test("the all caught up state links back to the deck", () => {
  setup({ cards: [], nextDueAt: "2026-12-05T15:00:00Z" });
  expect(screen.getByRole("link", { name: "Back to deck" })).toHaveAttribute("href", "/decks/d1");
});

test("empty state with no cards links to add some", () => {
  setup({ cards: [], nextDueAt: null });
  expect(screen.getByText("This deck has no cards yet.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /add cards/i })).toHaveAttribute("href", "/decks/d1");
});

test("after the last card there is a way out: retry and back to deck", async () => {
  const { onBatchDone } = setup({ cards: [mk(1)] });
  await userEvent.click(screen.getByRole("button", { name: "Show answer" }));
  await userEvent.click(screen.getByRole("button", { name: "Good" }));
  expect(onBatchDone).toHaveBeenCalledTimes(1);
  await userEvent.click(await screen.findByRole("button", { name: "Check for more cards" }));
  expect(onBatchDone).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("link", { name: "Back to deck" })).toHaveAttribute("href", "/decks/d1");
});

test("space on a focused grade button activates it natively, exactly once", async () => {
  const { grade } = setup();
  await userEvent.keyboard(" ");
  const good = screen.getByRole("button", { name: "Good" });
  good.focus();
  await userEvent.keyboard(" ");
  expect(grade).toHaveBeenCalledTimes(1);
  expect(grade).toHaveBeenCalledWith({ cardId: "c1", expectedReps: 3, grade: 3 });
});

test("a repeating digit keydown does not grade", async () => {
  const { grade } = setup();
  await userEvent.keyboard(" ");
  fireEvent.keyDown(window, { key: "3", repeat: true });
  expect(grade).not.toHaveBeenCalled();
});

test("before reveal, space on the Show answer button is left to the browser", () => {
  setup();
  const btn = screen.getByRole("button", { name: "Show answer" });
  btn.focus();
  expect(fireEvent.keyDown(btn, { key: " " })).toBe(true);
  expect(screen.queryByText("back 1")).not.toBeInTheDocument();
});
