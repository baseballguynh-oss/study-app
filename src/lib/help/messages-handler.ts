import { isUuid } from "@/lib/ids";
import { BadRequestError } from "@/lib/paywall/types";
import { withAiGate, type AiCtx, type AiGateDeps } from "@/lib/paywall/with-ai-gate";
import { runReply, withCode } from "./reply";
import type { HelpFileStore, HelpModel, HelpRepo } from "./types";

export const MAX_MESSAGE_CHARS = 8000;
/** Sent in place of an empty message when the student has just attached a file. */
export const FILE_ONLY_TEXT = "Here is my assignment.";

export type MessagesRoute = { params: Promise<{ threadId: string }> };

export type MessagesDeps = {
  /** Access and paywall deps for withAiGate; omitted in production (withAiGate loads its own). */
  gate?: AiGateDeps;
  isAvailable: () => boolean;
  /** Repo, model and file store; called only after access and the gate pass. */
  help: () => Promise<{ repo: HelpRepo; model: HelpModel; files: HelpFileStore }>;
  /** Logs a code; never student text or model output. */
  log: (code: string) => void;
};

const NDJSON_HEADERS = { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" };

/** The trimmed `text` of a `{ text: string }` body; at most MAX_MESSAGE_CHARS. Empty is allowed here (a file may be pending). */
async function readText(req: Request): Promise<string> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new BadRequestError();
  }
  const raw = typeof body === "object" && body !== null ? (body as { text?: unknown }).text : undefined;
  if (typeof raw !== "string") throw new BadRequestError();
  const text = raw.trim();
  if (text.length > MAX_MESSAGE_CHARS) throw new BadRequestError();
  return text;
}

/**
 * The help message route. The thread id and the body are checked before the gate, so a malformed request never spends a
 * use. A request the gate charged but that cannot go on (thread gone, empty text with no file, setup failure) gives the
 * use back.
 */
export function createMessagesHandler(deps: MessagesDeps): (req: Request, route: MessagesRoute) => Promise<Response> {
  const bail = async (ctx: AiCtx<MessagesRoute>, body: { code: string }, status: number) => {
    await ctx.refundUse();
    return Response.json(body, { status });
  };

  return withAiGate<MessagesRoute>(
    "help",
    async (req, ctx) => {
      const { threadId } = await ctx.route.params;
      let text: string;
      try {
        text = await readText(req);
      } catch {
        return bail(ctx, { code: "BAD_REQUEST" }, 400); // unreachable: getThreadId already read this body
      }

      let help: Awaited<ReturnType<MessagesDeps["help"]>>;
      let thread;
      let filePending = false;
      try {
        help = await deps.help();
        thread = await help.repo.getThread(ctx.userId, threadId);
        if (thread && text === "") {
          filePending = (await help.repo.listAttachments(ctx.userId, threadId)).some((a) => a.messageId === null);
        }
      } catch (err) {
        deps.log(withCode("HELP_SETUP_FAILED", err));
        return bail(ctx, { code: "AI_UNAVAILABLE" }, 503);
      }
      if (!thread) return bail(ctx, { code: "THREAD_NOT_FOUND" }, 404);
      if (text === "") {
        if (!filePending) return bail(ctx, { code: "BAD_REQUEST" }, 400);
        text = FILE_ONLY_TEXT;
      }

      const stream = runReply({ ...help, log: deps.log }, ctx, { thread, text }, req.signal);
      return new Response(stream, { status: 200, headers: NDJSON_HEADERS });
    },
    {
      isAvailable: deps.isAvailable,
      deps: deps.gate,
      async getThreadId(req, route) {
        const { threadId } = await route.params;
        if (!isUuid(threadId)) throw new BadRequestError();
        await readText(req); // a malformed body is refused before any use is spent
        return threadId;
      },
    },
  );
}
