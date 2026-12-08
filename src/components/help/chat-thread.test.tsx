import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { HelpMessage } from "@/lib/help/types";
import { PaywallProvider } from "@/lib/paywall/client";
import { ChatThread, type ChatThreadProps } from "./chat-thread";

const T = "00000000-0000-4000-9000-000000000001";
const MESSAGES_URL = `/api/help/threads/${T}/messages`;
const ATTACHMENTS_URL = `/api/help/threads/${T}/attachments`;

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A 200 NDJSON response whose lines the test pushes one at a time. */
function liveStream() {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  return {
    response: new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson" } }),
    push: (line: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`)),
    close: () => controller.close(),
    error: (err: unknown) => controller.error(err),
  };
}

function ndjson(lines: unknown[]) {
  return new Response(lines.map((l) => `${JSON.stringify(l)}\n`).join(""), { status: 200 });
}

const msg = (o: Partial<HelpMessage> & { id: string; role: HelpMessage["role"]; content: string }): HelpMessage => ({
  incomplete: false,
  createdAt: "2026-12-07T20:00:00.000Z",
  attachmentIds: [],
  ...o,
});

function setup(props: Partial<ChatThreadProps> = {}) {
  const all: ChatThreadProps = {
    threadId: T,
    mode: "guide",
    title: "Bio Worksheet 4.2",
    initialMessages: [],
    attachmentCount: 0,
    needsFile: false,
    aiReady: true,
    ...props,
  };
  const user = userEvent.setup({ applyAccept: false });
  const view = render(
    <PaywallProvider>
      <ChatThread {...all} />
    </PaywallProvider>,
  );
  return { user, view, all };
}

const composer = () => screen.getByRole("textbox", { name: "Message" });
const sendButton = () => screen.getByRole("button", { name: "Send" });
const messageList = () => screen.getByRole("list", { name: "Messages" });

async function send(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.type(composer(), text);
  await user.click(sendButton());
}

test("shows the title, the mode hint and earlier messages", () => {
  setup({
    initialMessages: [
      msg({ id: "m1", role: "user", content: "What is osmosis?" }),
      msg({ id: "m2", role: "assistant", content: "Water moving", incomplete: true }),
    ],
  });
  expect(screen.getByRole("heading", { level: 1, name: "Bio Worksheet 4.2" })).toBeInTheDocument();
  expect(screen.getByText("I'll guide you with questions and hints.")).toBeInTheDocument();
  const items = within(messageList()).getAllByRole("listitem");
  expect(items).toHaveLength(2);
  expect(items[0]).toHaveTextContent("What is osmosis?");
  expect(items[1]).toHaveTextContent("Water moving");
  expect(items[1]).toHaveTextContent("(reply cut off)");
  expect(items[0]).not.toHaveTextContent("(reply cut off)");
});

test.each([
  ["answer", "I'll give you a full answer with the work shown."],
  ["tutor", "Ask me about any subject."],
] as const)("mode hint for %s", (mode, hint) => {
  setup({ mode });
  expect(screen.getByText(hint)).toBeInTheDocument();
});

test("streams a reply into the list", async () => {
  const { user } = setup();
  const live = liveStream();
  fetchMock.mockResolvedValueOnce(live.response);
  await send(user, "What is mitosis?");

  expect(fetchMock).toHaveBeenCalledWith(
    MESSAGES_URL,
    expect.objectContaining({ method: "POST", body: JSON.stringify({ text: "What is mitosis?" }) }),
  );
  expect(messageList()).toHaveAttribute("aria-live", "polite");
  expect(within(messageList()).getByText("What is mitosis?")).toBeInTheDocument();
  expect(composer()).toHaveValue("");
  expect(composer()).toBeDisabled();

  live.push({ type: "text", text: "Cell " });
  expect(await within(messageList()).findByText("Cell")).toBeInTheDocument();
  live.push({ type: "text", text: "division." });
  expect(await within(messageList()).findByText("Cell division.")).toBeInTheDocument();
  expect(composer()).toBeDisabled();

  live.push({ type: "done", messageId: "a1", remaining: 2 });
  live.close();
  await waitFor(() => expect(composer()).toBeEnabled());
  const items = within(messageList()).getAllByRole("listitem");
  expect(items).toHaveLength(2);
  expect(items[1]).toHaveTextContent("Cell division.");
  expect(items[1]).not.toHaveTextContent("(reply cut off)");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("a refusal after streamed text replaces the live bubble with done.text", async () => {
  const { user } = setup();
  const live = liveStream();
  fetchMock.mockResolvedValueOnce(live.response);
  await send(user, "Do my test for me");
  live.push({ type: "text", text: "Sure, here" });
  expect(await within(messageList()).findByText("Sure, here")).toBeInTheDocument();
  live.push({ type: "done", messageId: "a1", remaining: 1, text: "I can't help with that one. Let's get back to your schoolwork." });
  live.close();
  expect(
    await within(messageList()).findByText("I can't help with that one. Let's get back to your schoolwork."),
  ).toBeInTheDocument();
  expect(within(messageList()).queryByText("Sure, here")).not.toBeInTheDocument();
});

test("402 keeps the draft and opens the modal", async () => {
  const { user } = setup();
  fetchMock.mockResolvedValueOnce(json(402, { code: "UPGRADE_REQUIRED", reason: "DAILY_LIMIT", resetsAt: "2026-12-08T08:00:00Z" }));
  await send(user, "Help with question 3");
  expect(await screen.findByRole("heading", { name: "You've used your 3 free help sessions today" })).toBeInTheDocument();
  // The open modal hides the page from the accessibility tree.
  const hiddenComposer = () => screen.getByRole("textbox", { name: "Message", hidden: true });
  await waitFor(() => expect(hiddenComposer()).toHaveValue("Help with question 3"));
  expect(hiddenComposer()).toBeEnabled();
  expect(screen.queryByText("Help with question 3", { selector: "li" })).not.toBeInTheDocument();
  expect(screen.queryByRole("alert", { hidden: true })).not.toBeInTheDocument();
});

test("429 keeps the draft and leaves the message to the toast", async () => {
  const { user } = setup();
  fetchMock.mockResolvedValueOnce(json(429, { code: "FAIR_USE_LIMIT", resetsAt: "2026-12-08T00:00:00Z" }));
  await send(user, "Again");
  expect(await screen.findByText("You've hit today's limit. Try again later.")).toBeInTheDocument();
  await waitFor(() => expect(composer()).toHaveValue("Again"));
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("AI_UNAVAILABLE error line keeps the draft with copy", async () => {
  const { user } = setup();
  fetchMock.mockResolvedValueOnce(ndjson([{ type: "error", code: "AI_UNAVAILABLE" }]));
  await send(user, "Explain photosynthesis");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Something went wrong. Your use wasn't spent if nothing was answered. Try again.",
  );
  expect(composer()).toHaveValue("Explain photosynthesis");
  expect(composer()).toBeEnabled();
  expect(within(messageList()).queryByText("Explain photosynthesis")).not.toBeInTheDocument();
});

test("AI_BUSY error line shows the busy copy", async () => {
  const { user } = setup();
  fetchMock.mockResolvedValueOnce(ndjson([{ type: "error", code: "AI_BUSY" }]));
  await send(user, "Hi");
  expect(await screen.findByRole("alert")).toHaveTextContent("Help is busy right now. Try again in a minute.");
  expect(composer()).toHaveValue("Hi");
});

test("an error after some text keeps the partial reply marked cut off", async () => {
  const { user } = setup();
  fetchMock.mockResolvedValueOnce(ndjson([{ type: "text", text: "Half an answer" }, { type: "error", code: "AI_UNAVAILABLE" }]));
  await send(user, "Hi");
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  const items = within(messageList()).getAllByRole("listitem");
  expect(items.map((i) => i.textContent)).toEqual(["Hi", expect.stringContaining("Half an answer")]);
  expect(items[1]).toHaveTextContent("(reply cut off)");
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Something went wrong. Your use wasn't spent if nothing was answered. Try again.",
  );
  // The server saved the message with the partial reply, so the draft is not restored (no double send).
  expect(composer()).toHaveValue("");
});

test("a dropped stream after some text keeps both bubbles and clears the draft", async () => {
  const { user } = setup();
  const live = liveStream();
  fetchMock.mockResolvedValueOnce(live.response);
  await send(user, "Hi");
  live.push({ type: "text", text: "Half an answer" });
  expect(await within(messageList()).findByText("Half an answer")).toBeInTheDocument();
  live.error(new TypeError("network error"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Help isn't available right now. Try again in a bit.");
  const items = within(messageList()).getAllByRole("listitem");
  expect(items.map((i) => i.textContent)).toEqual(["Hi", expect.stringContaining("Half an answer")]);
  expect(items[1]).toHaveTextContent("(reply cut off)");
  expect(composer()).toHaveValue("");
  expect(composer()).toBeEnabled();
});

test("a dropped stream before any text restores the draft", async () => {
  const { user } = setup();
  const live = liveStream();
  fetchMock.mockResolvedValueOnce(live.response);
  await send(user, "Hi");
  live.error(new TypeError("network error"));
  expect(await screen.findByRole("alert")).toHaveTextContent("Help isn't available right now. Try again in a bit.");
  expect(within(messageList()).queryAllByRole("listitem")).toHaveLength(0);
  expect(composer()).toHaveValue("Hi");
});

test.each([
  [400, { code: "BAD_REQUEST" }, "That message couldn't be sent. Check it and try again."],
  [404, { code: "THREAD_NOT_FOUND" }, "This chat couldn't be found."],
  [503, { code: "AI_NOT_CONFIGURED" }, "Homework help isn't set up yet."],
  [503, { code: "GATE_UNAVAILABLE" }, "Help isn't available right now. Try again in a bit."],
  [500, null, "Help isn't available right now. Try again in a bit."],
])("%i %j shows inline copy and keeps the draft", async (status, body, copy) => {
  const { user } = setup();
  fetchMock.mockResolvedValueOnce(body ? json(status, body) : new Response("oops", { status }));
  await send(user, "Question");
  expect(await screen.findByRole("alert")).toHaveTextContent(copy);
  expect(composer()).toHaveValue("Question");
});

test("a network error shows the unavailable copy", async () => {
  const { user } = setup();
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await send(user, "Question");
  expect(await screen.findByRole("alert")).toHaveTextContent("Help isn't available right now. Try again in a bit.");
  expect(composer()).toHaveValue("Question");
});

test("401 shows sign-in link", async () => {
  const { user } = setup();
  fetchMock.mockResolvedValueOnce(json(401, { code: "SIGNED_OUT" }));
  await send(user, "Question");
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Your session ended. Sign in again.");
  expect(within(alert).getByRole("link", { name: "Sign in again." })).toHaveAttribute("href", "/login");
});

test("403 links to onboarding", async () => {
  const { user } = setup();
  fetchMock.mockResolvedValueOnce(json(403, { code: "ONBOARDING_REQUIRED" }));
  await send(user, "Question");
  const alert = await screen.findByRole("alert");
  expect(within(alert).getByRole("link", { name: "Finish setting up your account first." })).toHaveAttribute(
    "href",
    "/onboarding",
  );
});

const PANEL = "I can't open this assignment's files. Upload a PDF or a photo of it, or paste the questions below.";

test("ask-for-file panel shows only before any message or file", async () => {
  const first = setup({ needsFile: true });
  expect(screen.getByText(PANEL)).toBeInTheDocument();
  const input = screen.getByLabelText<HTMLInputElement>("Assignment file");
  expect(input).toHaveAttribute("accept", "application/pdf,image/png,image/jpeg,image/webp,image/gif");
  expect(screen.getByRole("button", { name: "Upload a file" })).toBeInTheDocument();
  expect(composer()).toBeEnabled();
  first.view.unmount();

  setup({ needsFile: true, initialMessages: [msg({ id: "m1", role: "user", content: "Q1" })] }).view.unmount();
  expect(screen.queryByText(PANEL)).not.toBeInTheDocument();
  setup({ needsFile: true, attachmentCount: 1 }).view.unmount();
  expect(screen.queryByText(PANEL)).not.toBeInTheDocument();
  setup({ needsFile: false }).view.unmount();
  expect(screen.queryByText(PANEL)).not.toBeInTheDocument();

  // Uploading a file hides it too.
  const { user } = setup({ needsFile: true });
  fetchMock.mockResolvedValueOnce(json(201, { id: "f1", mediaType: "application/pdf", sizeBytes: 1000 }));
  await user.upload(screen.getByLabelText("Assignment file"), new File(["%PDF-1.7"], "hw.pdf", { type: "application/pdf" }));
  expect(await screen.findByText("File added")).toBeInTheDocument();
  expect(screen.queryByText(PANEL)).not.toBeInTheDocument();
});

test("an uploaded file can be sent with empty text", async () => {
  const { user } = setup({ needsFile: true });
  expect(sendButton()).toBeDisabled();
  let resolveUpload!: (r: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (resolveUpload = r)));
  await user.upload(screen.getByLabelText("Assignment file"), new File(["%PDF-1.7"], "hw.pdf", { type: "application/pdf" }));
  expect(screen.getByRole("button", { name: "Uploading\u2026" })).toBeDisabled();
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  expect(url).toBe(ATTACHMENTS_URL);
  expect(init.method).toBe("POST");
  expect((init.body as FormData).get("file")).toBeInstanceOf(File);
  resolveUpload(json(201, { id: "f1", mediaType: "application/pdf", sizeBytes: 8 }));
  expect(await screen.findByText("File added")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Upload a file" })).toBeEnabled();

  fetchMock.mockResolvedValueOnce(ndjson([{ type: "text", text: "Got it." }, { type: "done", messageId: "a1", remaining: 2 }]));
  await user.click(sendButton());
  expect(fetchMock).toHaveBeenLastCalledWith(MESSAGES_URL, expect.objectContaining({ body: JSON.stringify({ text: "" }) }));
  expect(await within(messageList()).findByText("Got it.")).toBeInTheDocument();
  expect(within(messageList()).getByText("Here is my assignment.")).toBeInTheDocument();
  expect(screen.queryByText("File added")).not.toBeInTheDocument();
});

test("HEIC upload shows the type message", async () => {
  const { user } = setup({ needsFile: true });
  fetchMock.mockResolvedValueOnce(json(415, { code: "UNSUPPORTED_TYPE" }));
  await user.upload(screen.getByLabelText("Assignment file"), new File(["heic"], "IMG_0001.heic", { type: "image/heic" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Use a PDF, JPG, PNG, WebP or GIF.");
  expect(screen.queryByText("File added")).not.toBeInTheDocument();
  expect(sendButton()).toBeDisabled();
});

test.each([
  [409, { code: "TOO_MANY_FILES" }, "You can add up to 3 files to a chat."],
  [400, { code: "BAD_FILE" }, "That file is too big. Try a smaller photo or PDF."],
  [503, { code: "UPLOAD_UNAVAILABLE" }, "Couldn't upload that file. Try again."],
])("upload %i shows its copy", async (status, body, copy) => {
  const { user } = setup();
  fetchMock.mockResolvedValueOnce(json(status, body));
  await user.upload(screen.getByLabelText("Assignment file"), new File(["%PDF-1.7"], "hw.pdf", { type: "application/pdf" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(copy);
});

test("a failed upload network call shows the generic copy", async () => {
  const { user } = setup();
  fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await user.upload(screen.getByLabelText("Assignment file"), new File(["%PDF-1.7"], "hw.pdf", { type: "application/pdf" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't upload that file. Try again.");
});

test("aiReady false hides the composer", () => {
  setup({ aiReady: false, needsFile: true, initialMessages: [msg({ id: "m1", role: "user", content: "Earlier" })] });
  expect(screen.getByText("Homework help isn't set up yet.")).toBeInTheDocument();
  expect(screen.getByText("Earlier")).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Upload a file" })).not.toBeInTheDocument();
});

test("sending twice quickly posts once", async () => {
  const { user } = setup();
  const live = liveStream();
  fetchMock.mockResolvedValueOnce(live.response);
  await user.type(composer(), "Once please");
  const form = composer().closest("form")!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  await waitFor(() => expect(composer()).toBeDisabled());
  expect(sendButton()).toBeDisabled();
  fireEvent.submit(form);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  live.push({ type: "done", messageId: "a1", remaining: null });
  live.close();
  await waitFor(() => expect(composer()).toBeEnabled());
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
