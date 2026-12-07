import type Anthropic from "@anthropic-ai/sdk";
import { systemPrompt } from "./prompts";
import type { HelpMessage, HelpMode, UploadMediaType } from "./types";

export type FileBlock = { attachmentId: string; mediaType: UploadMediaType; base64: string };
export type ModelRequest = {
  system: string;
  messages: Anthropic.MessageParam[];
  maxTokens: number;
  effort: "low" | "medium";
};

export const HISTORY_WINDOW = 30;

type Block = Anthropic.TextBlockParam | Anthropic.ImageBlockParam | Anthropic.DocumentBlockParam;

function fileBlock(f: FileBlock): Block {
  if (f.mediaType === "application/pdf") {
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data: f.base64 } };
  }
  return { type: "image", source: { type: "base64", media_type: f.mediaType, data: f.base64 } };
}

export function buildModelRequest(input: {
  mode: HelpMode;
  context: string;
  history: HelpMessage[];
  newText: string;
  files: FileBlock[];
}): ModelRequest {
  let window = input.history.slice(-HISTORY_WINDOW);
  while (window.length > 0 && window[0].role !== "user") window = window.slice(1);

  const lead: Block[] = [{ type: "text", text: input.context }, ...input.files.map(fileBlock)];
  lead[lead.length - 1] = { ...lead[lead.length - 1], cache_control: { type: "ephemeral" } } as Block;

  const messages: Anthropic.MessageParam[] = window.map((m) => ({ role: m.role, content: m.content }));
  if (messages.length > 0) {
    messages[0] = { role: "user", content: [...lead, { type: "text", text: window[0].content }] };
    messages.push({ role: "user", content: input.newText });
  } else {
    messages.push({ role: "user", content: [...lead, { type: "text", text: input.newText }] });
  }

  const answer = input.mode === "answer";
  return {
    system: systemPrompt(input.mode),
    messages,
    maxTokens: answer ? 8000 : 2000,
    effort: answer ? "medium" : "low",
  };
}
