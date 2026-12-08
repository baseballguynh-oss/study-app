import { errorLogFields } from "@/lib/log-error";
import type { AiCtx } from "@/lib/paywall/with-ai-gate";
import { buildModelRequest, type FileBlock } from "./model-input";
import { contextText } from "./prompts";
import {
  HelpModelError,
  type HelpEvent,
  type HelpFileStore,
  type HelpModel,
  type HelpRepo,
  type HelpThread,
} from "./types";

export const REFUSAL_REPLY = "I can't help with that one. Let's get back to your schoolwork.";

export type ReplyDeps = {
  repo: HelpRepo;
  model: HelpModel;
  files: HelpFileStore;
  log: (code: string) => void;
  /** Total time a reply may take, from the call to runReply; defaults to REPLY_DEADLINE_MS. */
  deadlineMs?: number;
};

/**
 * The SDK timeout only covers the wait for response headers, not the streamed body. This bounds the whole reply
 * (file loading included) inside the route's 60 s maxDuration, so the exchange is still settled before the platform
 * kills the function.
 */
export const REPLY_DEADLINE_MS = 50_000;

export type ReplyLine =
  | { type: "text"; text: string }
  /** `text` is set only when the saved reply differs from what was streamed (a refusal after some text): show it instead. */
  | { type: "done"; messageId: string; remaining: number | null; text?: string }
  | { type: "error"; code: "AI_UNAVAILABLE" | "AI_BUSY" };

type End = Extract<HelpEvent, { type: "end" }>;

/** A short, identifier-like suffix for a log code: the error's own code (Postgres, model) when it has one. Never its message. */
const codeOf = (err: unknown): string => {
  const f = errorLogFields(err);
  return f.code ?? f.name;
};

/** `prefix`, plus the error's own short code (Postgres, Storage) when it has one. Never the message. */
export const withCode = (prefix: string, err: unknown): string => {
  const code = errorLogFields(err).code;
  return code ? `${prefix}:${code}` : prefix;
};

/**
 * Streams one help exchange as NDJSON: any number of `text` lines, then exactly one `done` or `error` line.
 * - Nothing produced (model failure, client abort, setup failure, a finished reply with no text): the use is refunded
 *   and nothing is saved.
 * - Some text, then a failure or abort: the partial reply is saved as incomplete and the use stays spent.
 * Logs carry codes only.
 */
export function runReply(
  deps: ReplyDeps,
  ctx: AiCtx<unknown>,
  input: { thread: HelpThread; text: string },
  signal: AbortSignal,
): ReadableStream<Uint8Array> {
  const { repo, model, files, log } = deps;
  const { thread, text } = input;
  const encoder = new TextEncoder();

  // The model sees one signal: the client's abort or the deadline, whichever comes first.
  const stop = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = !signal.aborted;
    stop.abort();
  }, deps.deadlineMs ?? REPLY_DEADLINE_MS);
  const onClientAbort = () => stop.abort();
  if (signal.aborted) stop.abort();
  else signal.addEventListener("abort", onClientAbort, { once: true });

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (line: ReplyLine) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        } catch {
          // The client went away and the stream was cancelled; keep going so the exchange is still settled.
        }
      };
      try {
        send(await exchange(send));
      } catch (err) {
        // Defensive: exchange() settles its own failures. Never leave the stream without a terminal line.
        log(`HELP_REPLY_FAILED:${codeOf(err)}`);
        send({ type: "error", code: "AI_UNAVAILABLE" });
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", onClientAbort);
        try {
          controller.close();
        } catch {
          // already cancelled
        }
      }
    },
  });

  async function recordUsage(end: End | undefined) {
    try {
      await ctx.recordUsage(end?.inputTokens ?? 0, end?.outputTokens ?? 0);
    } catch (err) {
      log(`HELP_USAGE_FAILED:${codeOf(err)}`);
    }
  }

  async function save(reply: string, incomplete: boolean): Promise<string | null> {
    try {
      const ids = await repo.saveExchange(ctx.userId, thread.id, { content: text }, { content: reply, incomplete });
      return ids.assistantMessageId;
    } catch (err) {
      log(withCode("HELP_SAVE_FAILED", err));
      return null;
    }
  }

  /** Settles with `work`, or rejects as soon as the stop signal fires (deadline or client abort), whichever is first. */
  function untilStopped<T>(work: Promise<T>): Promise<T> {
    if (stop.signal.aborted) return Promise.reject(new Error("stopped"));
    return new Promise<T>((resolve, reject) => {
      const onStop = () => reject(new Error("stopped"));
      stop.signal.addEventListener("abort", onStop, { once: true });
      work.then(resolve, reject).finally(() => stop.signal.removeEventListener("abort", onStop));
    });
  }

  async function load() {
    const [history, context, attachments] = await Promise.all([
      repo.listMessages(ctx.userId, thread.id),
      repo.assignmentContext(ctx.userId, thread.id),
      repo.listAttachments(ctx.userId, thread.id),
    ]);
    const blocks: FileBlock[] = await Promise.all(
      attachments.map(async (a) => ({
        attachmentId: a.id,
        mediaType: a.mediaType,
        base64: Buffer.from(await files.get(a.storagePath)).toString("base64"),
      })),
    );
    return buildModelRequest({
      mode: thread.mode,
      context: contextText(context, thread.title),
      history,
      newText: text,
      files: blocks,
    });
  }

  async function exchange(send: (line: ReplyLine) => void): Promise<ReplyLine> {
    let request;
    try {
      // A hanging Storage or database call must not outlive the deadline with the use still spent.
      request = await untilStopped(load());
    } catch (err) {
      if (!stop.signal.aborted) log(withCode("HELP_LOAD_FAILED", err));
      else if (timedOut) log("HELP_LOAD_TIMEOUT");
      await ctx.refundUse();
      return { type: "error", code: "AI_UNAVAILABLE" };
    }

    let streamed = "";
    let end: End | undefined;
    let failure: unknown;
    try {
      for await (const event of model.stream(request, stop.signal)) {
        if (event.type === "text") {
          streamed += event.text;
          send(event);
        } else {
          end = event;
        }
      }
    } catch (err) {
      failure = err;
    }

    if (!end) {
      // A client disconnect surfaces from the SDK as an API error; it is not a model failure. The deadline firing
      // surfaces the same way, but it is a TIMEOUT and is logged.
      const aborted = signal.aborted && !timedOut;
      const modelCode = timedOut ? "TIMEOUT" : failure instanceof HelpModelError ? failure.code : undefined;
      if (!aborted) log(modelCode ? `HELP_MODEL_${modelCode}` : failure ? `HELP_MODEL_FAILED:${codeOf(failure)}` : "HELP_MODEL_NO_END");
      const code = !aborted && (modelCode === "RATE_LIMITED" || modelCode === "OVERLOADED") ? "AI_BUSY" : "AI_UNAVAILABLE";
      if (streamed === "") {
        await ctx.refundUse();
      } else {
        await save(streamed, true);
        await recordUsage(undefined);
      }
      return { type: "error", code };
    }

    if (end.stopReason !== "refusal" && streamed.trim() === "") {
      // A finished reply with nothing in it is not help: give the use back and keep it out of the history.
      log("HELP_MODEL_EMPTY");
      await ctx.refundUse();
      return { type: "error", code: "AI_UNAVAILABLE" };
    }

    let reply = streamed;
    let shown = streamed;
    if (end.stopReason === "refusal") {
      if (streamed === "") {
        send({ type: "text", text: REFUSAL_REPLY });
        shown = REFUSAL_REPLY;
      }
      reply = REFUSAL_REPLY;
    }
    const messageId = await save(reply, false);
    await recordUsage(end);
    if (!messageId) return { type: "error", code: "AI_UNAVAILABLE" };
    const done: ReplyLine = { type: "done", messageId, remaining: ctx.gate.remaining };
    return reply === shown ? done : { ...done, text: reply };
  }
}
