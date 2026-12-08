import { expect, test } from "vitest";
import { readNdjson } from "./read-ndjson";

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
}

async function collect(body: ReadableStream<Uint8Array>): Promise<unknown[]> {
  const out: unknown[] = [];
  for await (const value of readNdjson(body)) out.push(value);
  return out;
}

test("joins lines split across chunks", async () => {
  const lines = await collect(
    streamOf(['{"type":"te', 'xt","text":"Hel"}\n{"type":"text",', '"text":"lo"}\n\n', '{"type":"done","messageId":"m1","remaining":null}\n']),
  );
  expect(lines).toEqual([
    { type: "text", text: "Hel" },
    { type: "text", text: "lo" },
    { type: "done", messageId: "m1", remaining: null },
  ]);
});

test("joins a multi-byte character split across chunks", async () => {
  const bytes = new TextEncoder().encode('{"text":"caf\u00e9 \u2026"}\n');
  const cut = bytes.length - 6; // inside the three-byte ellipsis
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, cut));
      controller.enqueue(bytes.slice(cut));
      controller.close();
    },
  });
  expect(await collect(body)).toEqual([{ text: "caf\u00e9 \u2026" }]);
});

test("ignores a trailing partial line at close", async () => {
  const lines = await collect(streamOf(['{"type":"text","text":"a"}\n', '{"type":"do']));
  expect(lines).toEqual([{ type: "text", text: "a" }]);
});
