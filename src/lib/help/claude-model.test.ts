import Anthropic, { APIConnectionTimeoutError } from "@anthropic-ai/sdk";
import { claudeHelpModel } from "./claude-model";
import { HelpModelError, type HelpEvent } from "./types";
import type { ModelRequest } from "./model-input";

const req: ModelRequest = { system: "SYS", messages: [{ role: "user", content: "hi" }], maxTokens: 2000, effort: "low" };

function stub(events: unknown[], final: unknown, failWith?: unknown) {
  const calls: { params: Record<string, unknown>; opts: unknown }[] = [];
  const client = {
    messages: {
      stream: (params: Record<string, unknown>, opts: unknown) => {
        calls.push({ params, opts });
        return {
          async *[Symbol.asyncIterator]() {
            for (const e of events) yield e;
            if (failWith) throw failWith;
          },
          finalMessage: async () => final,
        };
      },
    },
  };
  return { client: client as unknown as Anthropic, calls };
}
const delta = (text: string) => ({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
async function collect(it: AsyncIterable<HelpEvent>) {
  const out: HelpEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

test("yields text deltas then end with summed input tokens", async () => {
  const { client } = stub(
    [{ type: "message_start" }, delta("a"), { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: "" } }, delta("b")],
    { stop_reason: "end_turn", usage: { input_tokens: 10, cache_read_input_tokens: 5, cache_creation_input_tokens: 2, output_tokens: 7 } },
  );
  const out = await collect(claudeHelpModel(client, "m").stream(req, new AbortController().signal));
  expect(out).toEqual([
    { type: "text", text: "a" },
    { type: "text", text: "b" },
    { type: "end", stopReason: "end_turn", inputTokens: 17, outputTokens: 7 },
  ]);
});
test("null cache counts are treated as zero", async () => {
  const { client } = stub([], { stop_reason: null, usage: { input_tokens: 3, cache_read_input_tokens: null, cache_creation_input_tokens: null, output_tokens: 1 } });
  const out = await collect(claudeHelpModel(client, "m").stream(req, new AbortController().signal));
  expect(out).toEqual([{ type: "end", stopReason: null, inputTokens: 3, outputTokens: 1 }]);
});
test("sends no thinking or sampling params", async () => {
  const { client, calls } = stub([], { stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } });
  const signal = new AbortController().signal;
  await collect(claudeHelpModel(client, "claude-x").stream(req, signal));
  const p = calls[0].params;
  expect(p).toEqual({
    model: "claude-x",
    system: [{ type: "text", text: "SYS", cache_control: { type: "ephemeral" } }],
    messages: req.messages,
    max_tokens: 2000,
    output_config: { effort: "low" },
  });
  for (const k of ["thinking", "temperature", "top_p", "top_k", "budget_tokens"]) expect(k in p).toBe(false);
  expect(calls[0].opts).toEqual({ signal });
});
test("maps 429/529/timeout/other", async () => {
  const run = async (err: unknown) => {
    const { client } = stub([delta("a")], null, err);
    try {
      await collect(claudeHelpModel(client, "m").stream(req, new AbortController().signal));
    } catch (e) {
      return e;
    }
  };
  const api = (status: number) => Anthropic.APIError.generate(status, { type: "error" }, "x", new Headers());
  expect(await run(api(429))).toMatchObject({ code: "RATE_LIMITED" });
  expect(await run(api(529))).toMatchObject({ code: "OVERLOADED" });
  expect(await run(api(500))).toMatchObject({ code: "API_ERROR" });
  expect(await run(new APIConnectionTimeoutError())).toMatchObject({ code: "TIMEOUT" });
  expect(await run(new Error("boom"))).toBeInstanceOf(HelpModelError);
  expect(await run(new Error("boom"))).toMatchObject({ code: "API_ERROR" });
});
