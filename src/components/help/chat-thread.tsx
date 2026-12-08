"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { HelpMessage, HelpMode } from "@/lib/help/types";
import { FILE_ONLY_TEXT } from "@/lib/help/uploads";
import { usePaywallFetch } from "@/lib/paywall/client";
import { downscaleImage } from "./downscale-image";
import { readNdjson } from "./read-ndjson";

export type ChatThreadProps = {
  threadId: string;
  mode: HelpMode;
  title: string;
  initialMessages: HelpMessage[];
  attachmentCount: number;
  needsFile: boolean;
  aiReady: boolean;
};

type Bubble = { key: string; role: "user" | "assistant"; content: string; incomplete: boolean };

type Line =
  | { type: "text"; text: string }
  | { type: "done"; messageId: string; remaining: number | null; text?: string }
  | { type: "error"; code: string };

const MODE_HINTS: Record<HelpMode, string> = {
  guide: "I'll guide you with questions and hints.",
  answer: "I'll give you a full answer with the work shown.",
  tutor: "Ask me about any subject.",
};

const NOT_SET_UP = "Homework help isn't set up yet.";
const UNAVAILABLE = "Help isn't available right now. Try again in a bit.";
const ACCEPT = "application/pdf,image/png,image/jpeg,image/webp,image/gif";

const STREAM_ERRORS: Record<string, string> = {
  AI_BUSY: "Help is busy right now. Try again in a minute.",
  AI_UNAVAILABLE: "Something went wrong. Your use wasn't spent if nothing was answered. Try again.",
};

const UPLOAD_ERRORS: Record<number, string> = {
  415: "Use a PDF, JPG, PNG, WebP or GIF.",
  409: "You can add up to 3 files to a chat.",
  400: "That file is too big. Try a smaller photo or PDF.",
};
const UPLOAD_FAILED = "Couldn't upload that file. Try again.";

async function codeOf(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.json()) as { code?: unknown };
    return typeof body?.code === "string" ? body.code : undefined;
  } catch {
    return undefined;
  }
}

/** The inline message for a refused send; null when the paywall provider already shows one (402 modal, 429 toast). */
async function sendErrorFor(res: Response): Promise<ReactNode | null> {
  switch (res.status) {
    case 402:
    case 429:
      return null;
    case 400:
      return "That message couldn't be sent. Check it and try again.";
    case 404:
      return "This chat couldn't be found.";
    case 401:
      return (
        <>
          Your session ended.{" "}
          <Link href="/login" className="underline">
            Sign in again.
          </Link>
        </>
      );
    case 403:
      return (
        <Link href="/onboarding" className="underline">
          Finish setting up your account first.
        </Link>
      );
    case 503:
      return (await codeOf(res)) === "AI_NOT_CONFIGURED" ? NOT_SET_UP : UNAVAILABLE;
    default:
      return UNAVAILABLE;
  }
}

const isLine = (v: unknown): v is Line =>
  typeof v === "object" && v !== null && typeof (v as { type?: unknown }).type === "string";

export function ChatThread(props: ChatThreadProps) {
  const { threadId, mode, title, needsFile, aiReady } = props;
  const paywallFetch = usePaywallFetch();
  const [bubbles, setBubbles] = useState<Bubble[]>(() =>
    props.initialMessages.map((m) => ({ key: m.id, role: m.role, content: m.content, incomplete: m.incomplete })),
  );
  const [live, setLive] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [sendError, setSendError] = useState<ReactNode | null>(null);
  const [attachmentCount, setAttachmentCount] = useState(props.attachmentCount);
  const [pendingFiles, setPendingFiles] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const nextKey = useRef(0);

  const askForFile = needsFile && bubbles.length === 0 && attachmentCount === 0;
  const canSend = !sending && !uploading && (draft.trim() !== "" || pendingFiles > 0);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sendingRef.current) return;
    const text = draft.trim();
    if (text === "" && pendingFiles === 0) return;
    sendingRef.current = true;
    setSending(true);
    setSendError(null);

    const userKey = `local-${++nextKey.current}`;
    setBubbles((b) => [...b, { key: userKey, role: "user", content: text || FILE_ONLY_TEXT, incomplete: false }]);
    setDraft("");

    let streamed = "";
    // Nothing streamed: nothing was saved, so drop the optimistic message and restore the draft to retry. Some text
    // streamed: the server saved the message with the partial reply, so keep both and leave the draft cleared (a
    // resend would store the message twice and count twice against the cap).
    const fail = (message: ReactNode | null) => {
      if (streamed === "") {
        setDraft(draft);
        setBubbles((b) => b.filter((x) => x.key !== userKey));
      } else {
        setBubbles((b) => [...b, { key: `local-${++nextKey.current}`, role: "assistant", content: streamed, incomplete: true }]);
        setPendingFiles(0); // the saved message claimed them
      }
      setSendError(message);
    };

    try {
      const res = await paywallFetch(`/api/help/threads/${threadId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (res.status !== 200 || !res.body) {
        fail(await sendErrorFor(res));
        return;
      }
      setLive("");
      let end: Line | undefined;
      for await (const value of readNdjson(res.body)) {
        if (!isLine(value)) continue;
        if (value.type === "text") {
          streamed += value.text;
          setLive(streamed);
        } else {
          end = value;
          break;
        }
      }
      setLive(null);
      if (end?.type === "done") {
        const content = end.text ?? streamed;
        setBubbles((b) => [...b, { key: end.messageId, role: "assistant", content, incomplete: false }]);
        setPendingFiles(0);
      } else if (end?.type === "error") {
        fail(STREAM_ERRORS[end.code] ?? STREAM_ERRORS.AI_UNAVAILABLE);
      } else {
        fail(UNAVAILABLE);
      }
    } catch {
      setLive(null);
      fail(UNAVAILABLE);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  async function onFile(file: File | undefined) {
    if (!file || uploading) return;
    setUploading(true);
    setUploadError(null);
    try {
      const body = new FormData();
      body.append("file", await downscaleImage(file));
      const res = await fetch(`/api/help/threads/${threadId}/attachments`, { method: "POST", body });
      if (res.status === 201) {
        setAttachmentCount((n) => n + 1);
        setPendingFiles((n) => n + 1);
      } else {
        setUploadError(UPLOAD_ERRORS[res.status] ?? UPLOAD_FAILED);
      }
    } catch {
      setUploadError(UPLOAD_FAILED);
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  return (
    <div className="flex flex-1 flex-col gap-4">
      <h1 className="text-2xl font-semibold">{title}</h1>

      <ul aria-label="Messages" aria-live="polite" className="flex flex-col gap-3">
        {bubbles.map((b) => (
          <MessageBubble key={b.key} role={b.role} content={b.content} incomplete={b.incomplete} />
        ))}
        {live !== null && live !== "" ? <MessageBubble role="assistant" content={live} incomplete={false} /> : null}
      </ul>

      {!aiReady ? (
        <p className="rounded-md border p-3 text-sm">{NOT_SET_UP}</p>
      ) : (
        <>
          {askForFile ? (
            <p className="rounded-md border p-3 text-sm">
              I can&apos;t open this assignment&apos;s files. Upload a PDF or a photo of it, or paste the questions below.
            </p>
          ) : null}

          {sendError ? (
            <p role="alert" className="text-sm text-destructive">
              {sendError}
            </p>
          ) : null}

          <form onSubmit={onSubmit} className="flex flex-col gap-2">
            <p className="text-sm text-muted-foreground">{MODE_HINTS[mode]}</p>
            <textarea
              aria-label="Message"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={sending}
              rows={4}
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm"
            />
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInput}
                type="file"
                aria-label="Assignment file"
                accept={ACCEPT}
                className="sr-only"
                tabIndex={-1}
                onChange={(e) => void onFile(e.target.files?.[0])}
              />
              <Button
                type="button"
                variant="outline"
                disabled={uploading || sending}
                onClick={() => fileInput.current?.click()}
              >
                {uploading ? "Uploading\u2026" : "Upload a file"}
              </Button>
              {pendingFiles > 0 ? (
                <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium">File added</span>
              ) : null}
              <Button type="submit" className="ml-auto" disabled={!canSend}>
                Send
              </Button>
            </div>
            {uploadError ? (
              <p role="alert" className="text-sm text-destructive">
                {uploadError}
              </p>
            ) : null}
          </form>
        </>
      )}
    </div>
  );
}

function MessageBubble({ role, content, incomplete }: { role: "user" | "assistant"; content: string; incomplete: boolean }) {
  return (
    <li
      className={
        role === "user"
          ? "max-w-[85%] self-end rounded-md bg-muted p-3 whitespace-pre-wrap"
          : "max-w-[85%] self-start rounded-md border p-3 whitespace-pre-wrap"
      }
    >
      {content}
      {incomplete ? <span className="mt-1 block text-xs text-muted-foreground">(reply cut off)</span> : null}
    </li>
  );
}
