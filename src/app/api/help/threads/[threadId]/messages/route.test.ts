import type { UserAccess } from "@/lib/auth/access";
import { fakeFileStore, fakeHelpModel, fakeHelpRepo, type FakeHelpRepo } from "@/lib/help/test-fakes";
import { fakeRepo, type FakeRepo, type FakeRepoOptions } from "@/lib/paywall/test-fakes";
import { ThreadNotFoundError } from "@/lib/paywall/types";
import { POST } from "./route";

vi.mock("@/lib/help/config", () => ({ helpConfig: vi.fn() }));
vi.mock("@/lib/help/server", () => ({ helpServerDeps: vi.fn() }));
import * as helpConfig from "@/lib/help/config";
import { createMessagesHandler } from "@/lib/help/messages-handler";

const U = "00000000-0000-4000-8000-0000000000aa";
const OTHER = "00000000-0000-4000-8000-0000000000bb";

/** The paywall fake does not know threads; mirror consume_help_use, which raises P0002 for a thread the user doesn't own. */
function ownedThreadsOnly(paywall: FakeRepo, help: FakeHelpRepo): FakeRepo {
  const consume = paywall.consumeHelpUse.bind(paywall);
  paywall.consumeHelpUse = async (userId, threadId, now) => {
    if (!(await help.getThread(userId, threadId))) {
      paywall.calls.consumeHelpUse++;
      throw new ThreadNotFoundError();
    }
    return consume(userId, threadId, now);
  };
  return paywall;
}

async function setup(opts: { paywall?: FakeRepoOptions; access?: UserAccess; available?: boolean } = {}) {
  const help = fakeHelpRepo();
  const paywall = ownedThreadsOnly(fakeRepo(opts.paywall), help);
  const model = fakeHelpModel([
    { type: "text", text: "Hi! " },
    { type: "text", text: "What do you know already?" },
    { type: "end", stopReason: "end_turn", inputTokens: 900, outputTokens: 12 },
  ]);
  const files = fakeFileStore();
  const getAccess = vi.fn(async (): Promise<UserAccess> => opts.access ?? { kind: "ok", userId: U });
  const helpDeps = vi.fn(async () => ({ repo: help, model, files }));
  const log = vi.fn();
  const POST = createMessagesHandler({
    gate: { getAccess, repo: paywall },
    isAvailable: () => opts.available ?? true,
    help: helpDeps,
    log,
  });
  const mine = await help.createTutorThread(U);
  const theirs = await help.createTutorThread(OTHER);
  const send = (threadId: string, body: unknown = { text: "How do I start?" }) =>
    POST(
      new Request(`http://app.test/api/help/threads/${threadId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
      { params: Promise.resolve({ threadId }) },
    );
  return { help, paywall, model, files, getAccess, helpDeps, log, mine, theirs, send };
}

const lines = async (res: Response) =>
  (await res.text())
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as Record<string, unknown>);

test("free user out of uses gets 402 DAILY_LIMIT and the model is never called", async () => {
  const env = await setup({ paywall: { usesLeft: 0 } });
  const res = await env.send(env.mine.id);
  expect(res.status).toBe(402);
  expect(await res.json()).toEqual({ code: "UPGRADE_REQUIRED", reason: "DAILY_LIMIT", resetsAt: expect.any(String) });
  expect(env.model.calls).toBe(0);
  expect(env.helpDeps).not.toHaveBeenCalled();
  expect(await env.help.listMessages(U, env.mine.id)).toEqual([]);
});

test("SESSION_LIMIT 402 at 15 messages", async () => {
  const env = await setup({ paywall: { sessionMessages: 15 } });
  const res = await env.send(env.mine.id);
  expect(res.status).toBe(402);
  expect(await res.json()).toEqual({ code: "UPGRADE_REQUIRED", reason: "SESSION_LIMIT" });
  expect(env.paywall.calls.consumeHelpUse).toBe(0);
  expect(env.model.calls).toBe(0);
});

test("premium over 200 messages gets 429", async () => {
  const env = await setup({ paywall: { premium: true, messagesToday: 200 } });
  const res = await env.send(env.mine.id);
  expect(res.status).toBe(429);
  expect(await res.json()).toEqual({ code: "FAIR_USE_LIMIT", resetsAt: expect.any(String) });
  expect(env.model.calls).toBe(0);
});

test("400 for a non-UUID thread id", async () => {
  const env = await setup();
  const res = await env.send("not-a-uuid");
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ code: "BAD_REQUEST" });
  expect(env.paywall.calls.consumeHelpUse).toBe(0);
  expect(env.model.calls).toBe(0);
});

test.each([
  ["bad JSON", "{not json"],
  ["no text", {}],
  ["text not a string", { text: 5 }],
  ["text over 8000 chars", { text: "a".repeat(8001) }],
])("400 for %s, before any use is spent", async (_name, body) => {
  const env = await setup();
  const res = await env.send(env.mine.id, body);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ code: "BAD_REQUEST" });
  expect(env.paywall.calls.consumeHelpUse).toBe(0);
  expect(env.model.calls).toBe(0);
});

test("8000 chars after trimming is allowed", async () => {
  const env = await setup();
  const res = await env.send(env.mine.id, { text: `  ${"a".repeat(8000)}  ` });
  expect(res.status).toBe(200);
  await res.text();
});

test("400 for empty text with no pending file", async () => {
  const env = await setup();
  const res = await env.send(env.mine.id, { text: "   " });
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ code: "BAD_REQUEST" });
  expect(env.model.calls).toBe(0);
  // The gate charged the first message of the thread; a rejected request gives it back.
  expect(env.paywall.refunded).toEqual(env.paywall.consumed);
  expect(env.paywall.refunded).toHaveLength(1);
});

test("empty text with a pending file is sent as the fixed prompt", async () => {
  const env = await setup();
  await env.files.put(`${U}/${env.mine.id}/f`, new Uint8Array([1, 2, 3]), "image/png");
  await env.help.addAttachment(U, env.mine.id, {
    id: "00000000-0000-4000-a000-000000000001",
    mediaType: "image/png",
    storagePath: `${U}/${env.mine.id}/f`,
    sizeBytes: 3,
  });
  const res = await env.send(env.mine.id, { text: "" });
  expect(res.status).toBe(200);
  expect((await lines(res)).at(-1)?.type).toBe("done");
  const messages = await env.help.listMessages(U, env.mine.id);
  expect(messages[0]).toMatchObject({ role: "user", content: "Here is my assignment." });
});

test.each([
  ["free", {}],
  ["premium", { premium: true }],
] as const)("404 for another user's thread, premium included (%s)", async (_tier, paywall) => {
  const env = await setup({ paywall });
  const res = await env.send(env.theirs.id);
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ code: "THREAD_NOT_FOUND" });
  expect(env.model.calls).toBe(0);
  expect(await env.help.listMessages(OTHER, env.theirs.id)).toEqual([]);
});

test("503 AI_NOT_CONFIGURED without a key and no use consumed", async () => {
  const env = await setup({ available: false });
  const res = await env.send(env.mine.id);
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ code: "AI_NOT_CONFIGURED" });
  expect(env.getAccess).not.toHaveBeenCalled();
  expect(Object.values(env.paywall.calls).reduce((a, b) => a + b, 0)).toBe(0);
  expect(env.model.calls).toBe(0);
});

test("401 signed out", async () => {
  const env = await setup({ access: { kind: "signed_out" } });
  const res = await env.send(env.mine.id);
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ code: "SIGNED_OUT" });
  expect(env.helpDeps).not.toHaveBeenCalled();
});

test("403 not onboarded", async () => {
  const env = await setup({ access: { kind: "not_onboarded", userId: U } });
  const res = await env.send(env.mine.id);
  expect(res.status).toBe(403);
  expect(env.model.calls).toBe(0);
});

test("200 ndjson on success", async () => {
  const env = await setup();
  const res = await env.send(env.mine.id);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("application/x-ndjson; charset=utf-8");
  expect(res.headers.get("cache-control")).toBe("no-store");
  const body = await lines(res);
  const messages = await env.help.listMessages(U, env.mine.id);
  expect(body).toEqual([
    { type: "text", text: "Hi! " },
    { type: "text", text: "What do you know already?" },
    { type: "done", messageId: messages[1].id, remaining: 2 },
  ]);
  expect(messages.map((m) => m.content)).toEqual(["How do I start?", "Hi! What do you know already?"]);
  expect(env.paywall.consumed).toEqual([{ userId: U, threadId: env.mine.id }]);
  expect(env.paywall.recorded).toEqual([{ userId: U, inputTokens: 900, outputTokens: 12 }]);
  expect(env.paywall.refunded).toEqual([]);
});

test("a model failure before output refunds the use through the gate", async () => {
  const env = await setup();
  env.model.stream = async function* () {
    throw new (await import("@/lib/help/types")).HelpModelError("OVERLOADED");
  };
  const res = await env.send(env.mine.id);
  expect(res.status).toBe(200);
  expect(await lines(res)).toEqual([{ type: "error", code: "AI_BUSY" }]);
  expect(env.paywall.refunded).toEqual([{ userId: U, threadId: env.mine.id }]);
});

test("help deps failing after the gate refunds and returns 503 without throwing", async () => {
  const env = await setup();
  env.helpDeps.mockRejectedValue(new Error("storage misconfigured"));
  const res = await env.send(env.mine.id);
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ code: "AI_UNAVAILABLE" });
  expect(env.paywall.refunded).toHaveLength(1);
  expect(env.log).toHaveBeenCalledWith("HELP_SETUP_FAILED");
});

test("the exported POST answers 503 AI_NOT_CONFIGURED when helpConfig is null, before access", async () => {
  vi.mocked(helpConfig.helpConfig).mockReturnValue(null);
  const threadId = "00000000-0000-4000-8000-000000000001";
  const res = await POST(new Request(`http://app.test/api/help/threads/${threadId}/messages`, { method: "POST", body: "{}" }), {
    params: Promise.resolve({ threadId }),
  });
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ code: "AI_NOT_CONFIGURED" });
});
