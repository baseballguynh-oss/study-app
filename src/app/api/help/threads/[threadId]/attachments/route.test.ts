import type { UserAccess } from "@/lib/auth/access";
import { createAttachmentsHandler, type AttachmentsRoute } from "@/lib/help/attachments-handler";
import { MAX_UPLOAD_BYTES } from "@/lib/help/uploads";
import { fakeFileStore, fakeHelpRepo } from "@/lib/help/test-fakes";
import { POST } from "./route";

const U = "00000000-0000-4000-8000-0000000000aa";
const OTHER = "00000000-0000-4000-8000-0000000000bb";

const pdf = (extra = 0) => {
  const b = new Uint8Array(16 + extra);
  b.set([0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
  return b;
};
const heic = () => new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0, 0, 0, 0]);

async function setup(access: UserAccess = { kind: "ok", userId: U }) {
  const help = fakeHelpRepo();
  const files = fakeFileStore();
  const log = vi.fn();
  const getAccess = vi.fn(async () => access);
  const helpDeps = vi.fn(async () => ({ repo: help, files }));
  const handler = createAttachmentsHandler({ getAccess, help: helpDeps, log });
  const mine = await help.createTutorThread(U);
  const theirs = await help.createTutorThread(OTHER);
  const upload = (threadId: string, bytes: Uint8Array | null = pdf(), name = "hw.pdf", headers: Record<string, string> = {}) => {
    const form = new FormData();
    if (bytes) form.set("file", new File([bytes as BlobPart], name));
    const route: AttachmentsRoute = { params: Promise.resolve({ threadId }) };
    return handler(new Request(`http://app.test/api/help/threads/${threadId}/attachments`, { method: "POST", body: form, headers }), route);
  };
  return { help, files, log, getAccess, helpDeps, mine, theirs, upload };
}

test("route exports only POST", () => {
  expect(typeof POST).toBe("function");
});

test("stores a pdf and returns 201", async () => {
  const env = await setup();
  const res = await env.upload(env.mine.id);
  expect(res.status).toBe(201);
  const body = (await res.json()) as { id: string; mediaType: string; sizeBytes: number };
  expect(body).toEqual({ id: expect.any(String), mediaType: "application/pdf", sizeBytes: 16 });
  const [att] = await env.help.listAttachments(U, env.mine.id);
  expect(att.id).toBe(body.id);
  expect(att.storagePath).toMatch(new RegExp(`^${U}/${env.mine.id}/[0-9a-f-]{36}$`));
  expect(att.storagePath).not.toContain("hw");
  expect([...env.files.objects.keys()]).toEqual([att.storagePath]);
});

test("HEIC -> 415 and nothing stored", async () => {
  const env = await setup();
  const res = await env.upload(env.mine.id, heic(), "photo.heic");
  expect(res.status).toBe(415);
  expect(await res.json()).toEqual({ code: "UNSUPPORTED_TYPE" });
  expect(env.files.objects.size).toBe(0);
  expect(await env.help.listAttachments(U, env.mine.id)).toEqual([]);
});

test("missing and empty file -> 400 BAD_FILE", async () => {
  const env = await setup();
  for (const bytes of [null, new Uint8Array()]) {
    const res = await env.upload(env.mine.id, bytes);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: "BAD_FILE" });
  }
});

test("4 MB + 1 byte -> 400, exactly 4 MB is accepted", async () => {
  const env = await setup();
  const big = await env.upload(env.mine.id, pdf(MAX_UPLOAD_BYTES + 1 - 16));
  expect(big.status).toBe(400);
  expect(await big.json()).toEqual({ code: "BAD_FILE" });
  expect(env.files.objects.size).toBe(0);
  const ok = await env.upload(env.mine.id, pdf(MAX_UPLOAD_BYTES - 16));
  expect(ok.status).toBe(201);
});

test("a huge Content-Length is refused before the thread lookup or body read", async () => {
  const env = await setup();
  const res = await env.upload(env.mine.id, pdf(), "hw.pdf", { "content-length": String(MAX_UPLOAD_BYTES + 64 * 1024 + 1) });
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ code: "BAD_FILE" });
  expect(env.helpDeps).not.toHaveBeenCalled();
});

test("fourth file -> 409", async () => {
  const env = await setup();
  for (let i = 0; i < 3; i++) expect((await env.upload(env.mine.id)).status).toBe(201);
  const res = await env.upload(env.mine.id);
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ code: "TOO_MANY_FILES" });
  expect(env.files.objects.size).toBe(3);
});

test("another user's thread -> 404", async () => {
  const env = await setup();
  const res = await env.upload(env.theirs.id);
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ code: "THREAD_NOT_FOUND" });
  expect(env.files.objects.size).toBe(0);
});

test("a malformed thread id -> 400 BAD_REQUEST", async () => {
  const env = await setup();
  const res = await env.upload("not-a-uuid");
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ code: "BAD_REQUEST" });
  expect(env.helpDeps).not.toHaveBeenCalled();
});

test("DB insert failure removes the stored object and returns 503", async () => {
  const env = await setup();
  env.help.addAttachment = async () => {
    throw Object.assign(new Error("secret hw.pdf"), { code: "XX000" });
  };
  const res = await env.upload(env.mine.id, pdf(), "secret-name.pdf");
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ code: "UPLOAD_UNAVAILABLE" });
  expect(env.files.objects.size).toBe(0);
  expect(JSON.stringify(env.log.mock.calls)).not.toContain("secret");
});

test("a store failure returns 503 and saves nothing", async () => {
  const env = await setup();
  env.files.failPut = true;
  const res = await env.upload(env.mine.id);
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ code: "UPLOAD_UNAVAILABLE" });
  expect(await env.help.listAttachments(U, env.mine.id)).toEqual([]);
});

test("signed out -> 401, not onboarded -> 403", async () => {
  const out = await setup({ kind: "signed_out" });
  const res = await out.upload(out.mine.id);
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ code: "SIGNED_OUT" });
  expect(out.helpDeps).not.toHaveBeenCalled();
  const pending = await setup({ kind: "not_onboarded", userId: U });
  expect((await pending.upload(pending.mine.id)).status).toBe(403);
});
