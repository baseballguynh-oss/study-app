import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import type { FormAction } from "@/lib/actions/form-state";
import { AddCardForm, CardRow, DeckSettingsForm, DeleteDeckForm, NewDeckForm } from "./deck-forms";

const failing = vi.fn(async () => ({ error: "Give the deck a name." }));
const succeeding = vi.fn(async () => ({ error: null }));

test("the new deck form shows an action error in an alert region", async () => {
  render(<NewDeckForm action={failing} tests={[]} />);
  await userEvent.click(screen.getByRole("button", { name: "Create deck" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Give the deck a name.");
});

test("the Add card form has Front and Back textareas limited to 2000 characters", () => {
  render(<AddCardForm action={failing} deckId="d1" />);
  for (const name of ["Front", "Back"]) {
    const box = screen.getByLabelText(name);
    expect(box.tagName).toBe("TEXTAREA");
    expect(box).toHaveAttribute("maxlength", "2000");
  }
});

test("Add card keeps what was typed when the action fails", async () => {
  render(<AddCardForm action={failing} deckId="d1" />);
  await userEvent.type(screen.getByLabelText("Front"), "hola");
  await userEvent.type(screen.getByLabelText("Back"), "hello");
  await userEvent.click(screen.getByRole("button", { name: "Add card" }));
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.getByLabelText("Front")).toHaveValue("hola");
});

test("Add card clears the form and refocuses Front on success", async () => {
  render(<AddCardForm action={succeeding} deckId="d1" />);
  await userEvent.type(screen.getByLabelText("Front"), "hola");
  await userEvent.type(screen.getByLabelText("Back"), "hello");
  await userEvent.click(screen.getByRole("button", { name: "Add card" }));
  await vi.waitFor(() => expect(screen.getByLabelText("Front")).toHaveValue(""));
  expect(screen.getByLabelText("Back")).toHaveValue("");
  expect(screen.getByLabelText("Front")).toHaveFocus();
});

test("the test link select lists the upcoming tests plus No test", () => {
  const tests = [
    { id: "t1", title: "Biology midterm" },
    { id: "t2", title: "Spanish quiz" },
  ];
  render(<DeckSettingsForm action={failing} deck={{ id: "d1", title: "Bio", testId: "t2" }} tests={tests} />);
  const select = screen.getByLabelText("Linked test");
  expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
    "No test",
    "Biology midterm",
    "Spanish quiz",
  ]);
  expect(select).toHaveValue("t2");
});

test("Delete deck asks for confirmation and does nothing when declined", async () => {
  const action = vi.fn(async () => ({ error: null }));
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<DeleteDeckForm action={action} deckId="d1" />);
  await userEvent.click(screen.getByRole("button", { name: "Delete deck" }));
  expect(confirm).toHaveBeenCalledWith("Delete this deck and all its cards?");
  expect(action).not.toHaveBeenCalled();
  confirm.mockRestore();
});

const CARD = {
  id: "c1",
  deckId: "d1",
  front: "old front",
  back: "old back",
  due: "2026-12-01T00:00:00Z",
  stability: 0,
  difficulty: 0,
  scheduledDays: 0,
  learningSteps: 0,
  reps: 0,
  lapses: 0,
  state: 0 as const,
  lastReview: null,
};

test("a failing card update keeps the edited text in both textareas and shows the error", async () => {
  const update = vi.fn(async () => ({ error: "The front of the card can't be empty." }));
  render(<CardRow card={CARD} updateAction={update} deleteAction={succeeding} />);
  const front = screen.getByLabelText("Front");
  const back = screen.getByLabelText("Back");
  await userEvent.clear(front);
  await userEvent.type(front, "new front");
  await userEvent.clear(back);
  await userEvent.type(back, "new back");
  await userEvent.click(screen.getByRole("button", { name: "Save card" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("The front of the card can't be empty.");
  expect(update).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText("Front")).toHaveValue("new front");
  expect(screen.getByLabelText("Back")).toHaveValue("new back");
});

test("a card update submits the card id with the edited text", async () => {
  const update = vi.fn<FormAction>(async () => ({ error: null }));
  render(<CardRow card={CARD} updateAction={update} deleteAction={succeeding} />);
  await userEvent.type(screen.getByLabelText("Front"), "!");
  await userEvent.click(screen.getByRole("button", { name: "Save card" }));
  await vi.waitFor(() => expect(update).toHaveBeenCalled());
  const data = update.mock.calls[0][1];
  expect(data.get("cardId")).toBe("c1");
  expect(data.get("front")).toBe("old front!");
});

test("a failing new deck keeps the typed name", async () => {
  render(<NewDeckForm action={failing} tests={[]} />);
  await userEvent.type(screen.getByLabelText("Deck name"), "Biology");
  await userEvent.click(screen.getByRole("button", { name: "Create deck" }));
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.getByLabelText("Deck name")).toHaveValue("Biology");
});

test("failing deck settings keep the edited name and linked test", async () => {
  const tests = [{ id: "t1", title: "Biology midterm" }];
  render(<DeckSettingsForm action={failing} deck={{ id: "d1", title: "Bio", testId: null }} tests={tests} />);
  await userEvent.type(screen.getByLabelText("Deck name"), " 101");
  await userEvent.selectOptions(screen.getByLabelText("Linked test"), "t1");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.getByLabelText("Deck name")).toHaveValue("Bio 101");
  expect(screen.getByLabelText("Linked test")).toHaveValue("t1");
});

test("each card row's Edit and Delete controls name the card", () => {
  render(<CardRow card={{ ...CARD, front: "x".repeat(60) }} updateAction={succeeding} deleteAction={succeeding} />);
  expect(screen.getByLabelText(`Edit card: ${"x".repeat(40)}`)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: `Delete card: ${"x".repeat(40)}` })).toBeInTheDocument();
});

test("forms that submit through a transition declare method=post, so a pre-hydration submit never puts text in the URL", () => {
  const { container } = render(
    <>
      <NewDeckForm action={failing} tests={[]} />
      <DeckSettingsForm action={failing} deck={{ id: "d1", title: "Bio", testId: null }} tests={[]} />
      <AddCardForm action={failing} deckId="d1" />
      <CardRow card={CARD} updateAction={failing} deleteAction={succeeding} />
    </>,
  );
  // The card's Delete form uses a plain form action (no transition), so only the four forms with fields count.
  const forms = [...container.querySelectorAll("form")].filter((f) => f.querySelector("input:not([type=hidden]), textarea"));
  expect(forms).toHaveLength(4);
  for (const f of forms) expect(f).toHaveAttribute("method", "post");
});

test("after a save, the card edit form shows the stored (trimmed) text", () => {
  const { rerender } = render(
    <CardRow card={{ ...CARD, front: "  spaced  ", back: "b" }} updateAction={succeeding} deleteAction={succeeding} />,
  );
  expect(screen.getByLabelText("Front")).toHaveValue("  spaced  ");
  rerender(<CardRow card={{ ...CARD, front: "spaced", back: "b" }} updateAction={succeeding} deleteAction={succeeding} />);
  expect(screen.getByLabelText("Front")).toHaveValue("spaced");
});

test("after a save, the deck settings form shows the stored (trimmed) name", () => {
  const { rerender } = render(
    <DeckSettingsForm action={succeeding} deck={{ id: "d1", title: "  Bio  ", testId: null }} tests={[]} />,
  );
  expect(screen.getByLabelText("Deck name")).toHaveValue("  Bio  ");
  rerender(<DeckSettingsForm action={succeeding} deck={{ id: "d1", title: "Bio", testId: null }} tests={[]} />);
  expect(screen.getByLabelText("Deck name")).toHaveValue("Bio");
});
