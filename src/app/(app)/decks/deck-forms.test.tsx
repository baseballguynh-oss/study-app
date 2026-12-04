import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { AddCardForm, DeckSettingsForm, DeleteDeckForm, NewDeckForm } from "./deck-forms";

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
