import type Anthropic from "@anthropic-ai/sdk";
import { APIConnectionTimeoutError, APIError } from "@anthropic-ai/sdk";
import type { ModelRequest } from "./model-input";
import { HelpModelError, type HelpEvent, type HelpModel } from "./types";

function toModelError(e: unknown): HelpModelError {
  if (e instanceof HelpModelError) return e;
  if (e instanceof APIConnectionTimeoutError) return new HelpModelError("TIMEOUT");
  if (e instanceof APIError) {
    if (e.status === 429) return new HelpModelError("RATE_LIMITED");
    if (e.status === 529) return new HelpModelError("OVERLOADED");
  }
  return new HelpModelError("API_ERROR");
}

export function claudeHelpModel(client: Anthropic, model: string): HelpModel {
  return {
    async *stream(req: ModelRequest, signal: AbortSignal): AsyncIterable<HelpEvent> {
      try {
        const stream = client.messages.stream(
          {
            model,
            system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
            messages: req.messages,
            max_tokens: req.maxTokens,
            output_config: { effort: req.effort },
          },
          { signal },
        );
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            yield { type: "text", text: event.delta.text };
          }
        }
        const final = await stream.finalMessage();
        const u = final.usage;
        yield {
          type: "end",
          stopReason: final.stop_reason,
          inputTokens: u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
          outputTokens: u.output_tokens,
        };
      } catch (e) {
        throw toModelError(e);
      }
    },
  };
}
