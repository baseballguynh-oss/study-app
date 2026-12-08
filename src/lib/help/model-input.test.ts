import type { HelpMessage } from "./types";
import { buildModelRequest, HISTORY_WINDOW } from "./model-input";

const msg = (i: number, role: "user" | "assistant", content = `m${i}`): HelpMessage => ({
  id: `${i}`, role, content, incomplete: false, createdAt: "", attachmentIds: [],
});
const base = { mode: "guide" as const, context: "CTX", newText: "NEW", files: [] };

test("files and context lead the first user turn with cache_control on the last of them", () => {
  const r = buildModelRequest({
    ...base,
    history: [msg(1, "user"), msg(2, "assistant")],
    files: [{ attachmentId: "a", mediaType: "image/png", base64: "AAA" }],
  });
  const first = r.messages[0].content as { type: string; cache_control?: unknown; text?: string }[];
  expect(first.map((b) => b.type)).toEqual(["text", "image", "text"]);
  expect(first[0].text).toBe("CTX");
  expect(first[0].cache_control).toBeUndefined();
  expect(first[1].cache_control).toEqual({ type: "ephemeral" });
  expect(first[2].text).toBe("m1");
  expect(r.messages.at(-1)).toEqual({ role: "user", content: "NEW" });
});
test("empty history: context and files lead the newText turn", () => {
  const r = buildModelRequest({ ...base, history: [] });
  expect(r.messages).toHaveLength(1);
  const c = r.messages[0].content as { type: string; text?: string; cache_control?: unknown }[];
  expect(c.map((b) => b.text)).toEqual(["CTX", "NEW"]);
  expect(c[0].cache_control).toEqual({ type: "ephemeral" });
});
test("window keeps the last 30 and never starts with assistant", () => {
  const history = Array.from({ length: 40 }, (_, i) => msg(i, i % 2 === 0 ? "user" : "assistant"));
  const r = buildModelRequest({ ...base, history });
  expect(HISTORY_WINDOW).toBe(30);
  // last 30 of 40 starts at index 10 (user); 30 history + newText
  expect(r.messages).toHaveLength(31);
  const odd = Array.from({ length: 31 }, (_, i) => msg(i, i % 2 === 0 ? "user" : "assistant"));
  const r2 = buildModelRequest({ ...base, history: odd });
  // last 30 of 31 starts at index 1 (assistant) -> dropped; the history ends with a user turn (index 30), which
  // newText is merged into so roles alternate
  expect(r2.messages).toHaveLength(29);
  expect(r2.messages.at(-1)).toEqual({ role: "user", content: "m30\n\nNEW" });
  expect(r2.messages[0].role).toBe("user");
});
test("incomplete assistant messages are sent as saved", () => {
  const h = [msg(1, "user"), { ...msg(2, "assistant", "partial"), incomplete: true }];
  const r = buildModelRequest({ ...base, history: h });
  expect(r.messages[1]).toEqual({ role: "assistant", content: "partial" });
});
test("pdf -> document block, png -> image block", () => {
  const r = buildModelRequest({
    ...base,
    history: [],
    files: [
      { attachmentId: "a", mediaType: "application/pdf", base64: "P" },
      { attachmentId: "b", mediaType: "image/png", base64: "I" },
    ],
  });
  const c = r.messages[0].content as { type: string; source?: unknown; cache_control?: unknown }[];
  expect(c[1]).toMatchObject({ type: "document", source: { type: "base64", media_type: "application/pdf", data: "P" } });
  expect(c[2]).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/png", data: "I" }, cache_control: { type: "ephemeral" } });
  expect(c[1].cache_control).toBeUndefined();
});
test("answer vs guide token and effort settings", () => {
  const a = buildModelRequest({ ...base, mode: "answer", history: [] });
  expect([a.maxTokens, a.effort]).toEqual([8000, "medium"]);
  for (const mode of ["guide", "tutor"] as const) {
    const g = buildModelRequest({ ...base, mode, history: [] });
    expect([g.maxTokens, g.effort]).toEqual([2000, "low"]);
  }
});
test("blank history messages are skipped and same-role neighbours are merged", () => {
  const h = [
    msg(1, "user", "Q1"),
    msg(2, "assistant", "  \n"),
    msg(3, "user", "Q2"),
    msg(4, "assistant", "A2"),
    msg(5, "user", "Q3"),
    msg(6, "assistant", ""),
  ];
  const r = buildModelRequest({ ...base, history: h });
  expect(r.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  const first = r.messages[0].content as { type: string; text?: string }[];
  expect(first.map((b) => b.text)).toEqual(["CTX", "Q1\n\nQ2"]);
  expect(r.messages[1]).toEqual({ role: "assistant", content: "A2" });
  expect(r.messages[2]).toEqual({ role: "user", content: "Q3\n\nNEW" });
});
test("a blank first user message leaves the next real turn first", () => {
  const h = [msg(1, "user", " "), msg(2, "assistant", "A1"), msg(3, "user", "Q2"), msg(4, "assistant", "A2")];
  const r = buildModelRequest({ ...base, history: h });
  expect(r.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  const first = r.messages[0].content as { type: string; text?: string }[];
  expect(first.map((b) => b.text)).toEqual(["CTX", "Q2"]);
  expect(r.messages[2]).toEqual({ role: "user", content: "NEW" });
});
