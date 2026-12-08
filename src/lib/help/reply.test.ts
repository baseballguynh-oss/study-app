import type { AiCtx } from "@/lib/paywall/with-ai-gate";
import { REFUSAL_REPLY, REPLY_DEADLINE_MS, runReply } from "./reply";
import { fakeFileStore, fakeHelpModel, fakeHelpRepo, type FakeModelStep } from "./test-fakes";
import { HelpModelError, type HelpThread } from "./types";

const U = "00000000-0000-4000-8000-0000000000aa";

const end = (inputTokens = 100, outputTokens = 10, stopReason: string | null = "end_turn"): FakeModelStep => ({
  type: "end",
  stopReason,
  inputTokens,
  outputTokens,
});

function fakeCtx(gate: AiCtx<unknown>["gate"] = { ok: true, premium: false, charged: true, remaining: 2 }) {
  return {
    userId: U,
    gate,
    route: undefined,
    recordUsage: vi.fn<(inputTokens: number, outputTokens: number) => Promise<void>>(async () => {}),
    refundUse: vi.fn(async () => {}),
  } satisfies AiCtx<unknown>;
}

async function setup(steps?: FakeModelStep[], opts: { deleteAssignment?: boolean } = {}) {
  const repo = fakeHelpRepo();
  const assignmentId = repo.addAssignment(U, { title: "Bio Worksheet 4.2", body: "Label the cell." });
  const thread = (await repo.openAssignmentThread(U, assignmentId, "guide")) as HelpThread;
  if (opts.deleteAssignment) repo.deleteAssignment(assignmentId);
  const model = fakeHelpModel(steps);
  const files = fakeFileStore();
  const log = vi.fn<(code: string) => void>();
  const ctx = fakeCtx();
  return { repo, thread, model, files, log, ctx };
}

type Env = Awaited<ReturnType<typeof setup>>;

async function run(env: Env, text = "What is a ribosome?", signal = new AbortController().signal, deadlineMs?: number) {
  const stream = runReply(
    { repo: env.repo, model: env.model, files: env.files, log: env.log, deadlineMs },
    env.ctx,
    { thread: env.thread, text },
    signal,
  );
  const body = await new Response(stream).text();
  expect(body.endsWith("\n")).toBe(true);
  return body
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

const terminal = (lines: Record<string, unknown>[]) => lines.filter((l) => l.type === "done" || l.type === "error");

test("streams text then done and saves the exchange", async () => {
  const env = await setup([{ type: "text", text: "Hel" }, { type: "text", text: "lo" }, end()]);
  const lines = await run(env);
  const messages = await env.repo.listMessages(U, env.thread.id);
  expect(messages.map((m) => [m.role, m.content, m.incomplete])).toEqual([
    ["user", "What is a ribosome?", false],
    ["assistant", "Hello", false],
  ]);
  expect(lines).toEqual([
    { type: "text", text: "Hel" },
    { type: "text", text: "lo" },
    { type: "done", messageId: messages[1].id, remaining: 2 },
  ]);
  expect(env.ctx.refundUse).not.toHaveBeenCalled();
  expect(env.log).not.toHaveBeenCalled();
});

test("refunds the use when the model fails before output", async () => {
  const env = await setup([{ type: "throw", error: new HelpModelError("API_ERROR") }]);
  const save = vi.spyOn(env.repo, "saveExchange");
  const lines = await run(env);
  expect(env.ctx.refundUse).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
  expect(env.ctx.recordUsage).not.toHaveBeenCalled();
  expect(lines).toEqual([{ type: "error", code: "AI_UNAVAILABLE" }]);
  expect(lines.at(-1)).toEqual({ type: "error", code: "AI_UNAVAILABLE" });
  expect(env.log).toHaveBeenCalledWith("HELP_MODEL_API_ERROR");
});

test("keeps a partial reply when the stream breaks after output", async () => {
  const env = await setup([{ type: "text", text: "Part of it" }, { type: "throw", error: new HelpModelError("TIMEOUT") }]);
  const lines = await run(env);
  const messages = await env.repo.listMessages(U, env.thread.id);
  expect(messages.map((m) => [m.role, m.content, m.incomplete])).toEqual([
    ["user", "What is a ribosome?", false],
    ["assistant", "Part of it", true],
  ]);
  expect(env.ctx.refundUse).not.toHaveBeenCalled();
  expect(env.ctx.recordUsage).toHaveBeenCalledWith(0, 0);
  expect(lines).toEqual([
    { type: "text", text: "Part of it" },
    { type: "error", code: "AI_UNAVAILABLE" },
  ]);
});

test("client abort before output refunds", async () => {
  const ac = new AbortController();
  const env = await setup([{ type: "call", fn: () => ac.abort() }, { type: "text", text: "never" }, end()]);
  const save = vi.spyOn(env.repo, "saveExchange");
  const lines = await run(env, "Hi", ac.signal);
  expect(env.ctx.refundUse).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
  expect(lines).toEqual([{ type: "error", code: "AI_UNAVAILABLE" }]);
  expect(env.log).not.toHaveBeenCalled(); // an abort is not a model failure
});

test("client abort after output keeps the partial reply and does not refund", async () => {
  const ac = new AbortController();
  const env = await setup([{ type: "text", text: "Half" }, { type: "call", fn: () => ac.abort() }, end()]);
  await run(env, "Hi", ac.signal);
  const messages = await env.repo.listMessages(U, env.thread.id);
  expect(messages.map((m) => [m.content, m.incomplete])).toEqual([
    ["Hi", false],
    ["Half", true],
  ]);
  expect(env.ctx.refundUse).not.toHaveBeenCalled();
  expect(env.log).not.toHaveBeenCalled();
});

test("refusal saves the fixed copy", async () => {
  expect(REFUSAL_REPLY).toBe("I can't help with that one. Let's get back to your schoolwork.");
  const env = await setup([end(50, 0, "refusal")]);
  const lines = await run(env);
  const messages = await env.repo.listMessages(U, env.thread.id);
  expect(messages[1]).toMatchObject({ role: "assistant", content: REFUSAL_REPLY, incomplete: false });
  expect(lines).toEqual([
    { type: "text", text: REFUSAL_REPLY },
    { type: "done", messageId: messages[1].id, remaining: 2 },
  ]);
});

test("refusal after streamed text saves the fixed copy without repeating it", async () => {
  const env = await setup([{ type: "text", text: "Sure, here" }, end(50, 3, "refusal")]);
  const lines = await run(env);
  const messages = await env.repo.listMessages(U, env.thread.id);
  expect(messages[1].content).toBe(REFUSAL_REPLY);
  expect(lines.filter((l) => l.type === "text")).toEqual([{ type: "text", text: "Sure, here" }]);
  expect(terminal(lines)).toEqual([{ type: "done", messageId: messages[1].id, remaining: 2, text: REFUSAL_REPLY }]);
});

test("done carries the saved text only when it differs from what was streamed", async () => {
  const refused = await setup([{ type: "text", text: "Sure, here" }, end(50, 3, "refusal")]);
  expect(terminal(await run(refused)).at(-1)).toMatchObject({ type: "done", text: REFUSAL_REPLY });

  const refusedBeforeText = await setup([end(50, 0, "refusal")]);
  expect(terminal(await run(refusedBeforeText)).at(-1)).not.toHaveProperty("text");

  const normal = await setup([{ type: "text", text: "Hi" }, end()]);
  expect(terminal(await run(normal)).at(-1)).not.toHaveProperty("text");
});

test.each([[[] as FakeModelStep[]], [[{ type: "text", text: " \n " }] as FakeModelStep[]]])(
  "a complete reply with no text refunds, saves nothing and logs a code (%#)",
  async (texts) => {
    const env = await setup([...texts, end(40, 1)]);
    const save = vi.spyOn(env.repo, "saveExchange");
    const lines = await run(env);
    expect(terminal(lines)).toEqual([{ type: "error", code: "AI_UNAVAILABLE" }]);
    expect(env.ctx.refundUse).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    expect(env.log).toHaveBeenCalledWith("HELP_MODEL_EMPTY");
  },
);

test("records usage with the end event's tokens", async () => {
  const env = await setup([{ type: "text", text: "ok" }, end(1200, 340)]);
  await run(env);
  expect(env.ctx.recordUsage).toHaveBeenCalledTimes(1);
  expect(env.ctx.recordUsage).toHaveBeenCalledWith(1200, 340);
});

test.each(["RATE_LIMITED", "OVERLOADED"] as const)("rate limit maps to AI_BUSY (%s)", async (code) => {
  const env = await setup([{ type: "throw", error: new HelpModelError(code) }]);
  const lines = await run(env);
  expect(lines).toEqual([{ type: "error", code: "AI_BUSY" }]);
  expect(env.ctx.refundUse).toHaveBeenCalledTimes(1);
});

test("context falls back to the snapshot title when the assignment is gone", async () => {
  const env = await setup(undefined, { deleteAssignment: true });
  const lines = await run(env);
  expect(terminal(lines)[0].type).toBe("done");
  const first = env.model.requests[0].messages[0];
  expect(first.role).toBe("user");
  expect((first.content as { type: string; text?: string }[])[0]).toMatchObject({
    type: "text",
    text: "Conversation topic: Bio Worksheet 4.2",
  });
});

test("uses the assignment context and the thread's history", async () => {
  const env = await setup();
  await env.repo.saveExchange(U, env.thread.id, { content: "First question" }, { content: "First hint", incomplete: false });
  await run(env, "Second question");
  const req = env.model.requests[0];
  expect(req.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  const lead = req.messages[0].content as { type: string; text?: string }[];
  expect(lead[0].text).toContain("Assignment: Bio Worksheet 4.2");
  expect(lead.at(-1)).toMatchObject({ type: "text", text: "First question" });
  expect(req.messages[2].content).toBe("Second question");
  expect(req.system).toContain("Socratic");
});

test("sends stored attachments as file blocks", async () => {
  const env = await setup();
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const path1 = `${U}/${env.thread.id}/one`;
  const path2 = `${U}/${env.thread.id}/two`;
  await env.files.put(path1, pdf, "application/pdf");
  await env.files.put(path2, png, "image/png");
  await env.repo.addAttachment(U, env.thread.id, {
    id: "00000000-0000-4000-a000-000000000001",
    mediaType: "application/pdf",
    storagePath: path1,
    sizeBytes: pdf.length,
  });
  await env.repo.addAttachment(U, env.thread.id, {
    id: "00000000-0000-4000-a000-000000000002",
    mediaType: "image/png",
    storagePath: path2,
    sizeBytes: png.length,
  });
  await run(env, "Here is my assignment.");
  const lead = env.model.requests[0].messages[0].content as unknown as Record<string, unknown>[];
  expect(lead[1]).toEqual({
    type: "document",
    source: { type: "base64", media_type: "application/pdf", data: Buffer.from(pdf).toString("base64") },
  });
  expect(lead[2]).toMatchObject({
    type: "image",
    source: { type: "base64", media_type: "image/png", data: Buffer.from(png).toString("base64") },
  });
  const messages = await env.repo.listMessages(U, env.thread.id);
  expect(messages[0].attachmentIds).toHaveLength(2);
});

test("a file that cannot be read refunds, saves nothing and logs a code", async () => {
  const env = await setup();
  await env.repo.addAttachment(U, env.thread.id, {
    id: "00000000-0000-4000-a000-000000000001",
    mediaType: "image/png",
    storagePath: `${U}/${env.thread.id}/missing`,
    sizeBytes: 4,
  });
  const lines = await run(env);
  expect(lines).toEqual([{ type: "error", code: "AI_UNAVAILABLE" }]);
  expect(env.model.calls).toBe(0);
  expect(env.ctx.refundUse).toHaveBeenCalledTimes(1);
  expect(await env.repo.listMessages(U, env.thread.id)).toEqual([]);
  expect(env.log).toHaveBeenCalledWith("HELP_LOAD_FAILED");
});

test("save failure after a complete reply ends with one error line, keeps the use and logs a code", async () => {
  const env = await setup([{ type: "text", text: "Answer" }, end(10, 2)]);
  vi.spyOn(env.repo, "saveExchange").mockRejectedValue(Object.assign(new Error("db said: What is a ribosome?"), { code: "08006" }));
  const lines = await run(env);
  expect(lines).toEqual([
    { type: "text", text: "Answer" },
    { type: "error", code: "AI_UNAVAILABLE" },
  ]);
  expect(env.ctx.refundUse).not.toHaveBeenCalled();
  expect(env.ctx.recordUsage).toHaveBeenCalledWith(10, 2);
  expect(env.log).toHaveBeenCalledWith("HELP_SAVE_FAILED:08006");
  expect(JSON.stringify(env.log.mock.calls)).not.toContain("ribosome");
});

test("recordUsage throwing still ends with done", async () => {
  const env = await setup();
  env.ctx.recordUsage.mockRejectedValue(new Error("usage down"));
  const lines = await run(env);
  expect(terminal(lines)).toHaveLength(1);
  expect(lines.at(-1)?.type).toBe("done");
});

test("a stream that stops without an end event is a failure", async () => {
  const env = await setup([]);
  const lines = await run(env);
  expect(lines).toEqual([{ type: "error", code: "AI_UNAVAILABLE" }]);
  expect(env.ctx.refundUse).toHaveBeenCalledTimes(1);
});

test("the default deadline fits inside the route's 60 s limit", () => {
  expect(REPLY_DEADLINE_MS).toBeLessThan(60_000);
  expect(REPLY_DEADLINE_MS).toBeGreaterThanOrEqual(45_000);
});

test("deadline before any output: refunds, saves nothing, logs TIMEOUT", async () => {
  const env = await setup([{ type: "hang" }]);
  const save = vi.spyOn(env.repo, "saveExchange");
  const lines = await run(env, "Hi", undefined, 20);
  expect(lines).toEqual([{ type: "error", code: "AI_UNAVAILABLE" }]);
  expect(env.ctx.refundUse).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
  expect(env.log).toHaveBeenCalledWith("HELP_MODEL_TIMEOUT");
});

test("deadline after some output: saves the partial reply, keeps the use, logs TIMEOUT", async () => {
  const env = await setup([{ type: "text", text: "Step 1" }, { type: "hang" }]);
  const lines = await run(env, "Hi", undefined, 20);
  expect(lines).toEqual([
    { type: "text", text: "Step 1" },
    { type: "error", code: "AI_UNAVAILABLE" },
  ]);
  const messages = await env.repo.listMessages(U, env.thread.id);
  expect(messages.map((m) => [m.content, m.incomplete])).toEqual([
    ["Hi", false],
    ["Step 1", true],
  ]);
  expect(env.ctx.refundUse).not.toHaveBeenCalled();
  expect(env.ctx.recordUsage).toHaveBeenCalledWith(0, 0);
  expect(env.log).toHaveBeenCalledWith("HELP_MODEL_TIMEOUT");
});

test("a client abort while the model hangs is not logged as a timeout", async () => {
  const ac = new AbortController();
  const env = await setup([{ type: "hang" }]);
  setTimeout(() => ac.abort(), 5);
  const lines = await run(env, "Hi", ac.signal, 10_000);
  expect(lines).toEqual([{ type: "error", code: "AI_UNAVAILABLE" }]);
  expect(env.ctx.refundUse).toHaveBeenCalledTimes(1);
  expect(env.log).not.toHaveBeenCalled();
});

async function hangingFileSetup() {
  const env = await setup();
  await env.repo.addAttachment(U, env.thread.id, {
    id: "00000000-0000-4000-a000-000000000001",
    mediaType: "image/png",
    storagePath: `${U}/${env.thread.id}/slow`,
    sizeBytes: 4,
  });
  env.files.get = () => new Promise<Uint8Array>(() => {});
  return env;
}

test("deadline while loading files: refunds, saves nothing, logs a load timeout", async () => {
  const env = await hangingFileSetup();
  const save = vi.spyOn(env.repo, "saveExchange");
  const lines = await run(env, "Hi", undefined, 20);
  expect(lines).toEqual([{ type: "error", code: "AI_UNAVAILABLE" }]);
  expect(env.model.calls).toBe(0);
  expect(env.ctx.refundUse).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
  expect(env.log.mock.calls).toEqual([["HELP_LOAD_TIMEOUT"]]);
});

test("a client abort while loading files refunds without logging", async () => {
  const env = await hangingFileSetup();
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 5);
  const lines = await run(env, "Hi", ac.signal, 10_000);
  expect(lines).toEqual([{ type: "error", code: "AI_UNAVAILABLE" }]);
  expect(env.model.calls).toBe(0);
  expect(env.ctx.refundUse).toHaveBeenCalledTimes(1);
  expect(env.log).not.toHaveBeenCalled();
});
