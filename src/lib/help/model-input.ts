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
  // Blank messages are skipped; neighbours left with the same role are merged, so roles still alternate and the
  // conversation starts with the student.
  const turns: { role: "user" | "assistant"; text: string }[] = [];
  const add = (role: "user" | "assistant", text: string) => {
    const last = turns.at(-1);
    if (last?.role === role) last.text = `${last.text}\n\n${text}`;
    else if (turns.length > 0 || role === "user") turns.push({ role, text });
  };
  for (const m of input.history.slice(-HISTORY_WINDOW)) {
    if (m.content.trim() !== "") add(m.role, m.content);
  }
  add("user", input.newText);

  const lead: Block[] = [{ type: "text", text: input.context }, ...input.files.map(fileBlock)];
  lead[lead.length - 1] = { ...lead[lead.length - 1], cache_control: { type: "ephemeral" } } as Block;

  const messages: Anthropic.MessageParam[] = turns.map((t, i) =>
    i === 0 ? { role: "user", content: [...lead, { type: "text", text: t.text }] } : { role: t.role, content: t.text },
  );

  const answer = input.mode === "answer";
  return {
    system: systemPrompt(input.mode),
    messages,
    maxTokens: answer ? 8000 : 2000,
    effort: answer ? "medium" : "low",
  };
}
