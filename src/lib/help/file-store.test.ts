import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseFileStore } from "./file-store";

type Result = { data?: unknown; error?: unknown };

function fakeAdmin(result: Result) {
  const calls: { op: string; args: unknown[] }[] = [];
  const bucket = {
    upload: async (...args: unknown[]) => (calls.push({ op: "upload", args }), result),
    download: async (...args: unknown[]) => (calls.push({ op: "download", args }), result),
    remove: async (...args: unknown[]) => (calls.push({ op: "remove", args }), result),
  };
  const from = vi.fn(() => bucket);
  return { admin: { storage: { from } } as unknown as SupabaseClient, calls, from };
}

test("put uploads to the help-uploads bucket without upsert", async () => {
  const { admin, calls, from } = fakeAdmin({ error: null });
  const b = new Uint8Array([1, 2]);
  await supabaseFileStore(admin).put("u/t/f", b, "image/png");
  expect(from).toHaveBeenCalledWith("help-uploads");
  expect(calls[0]).toEqual({ op: "upload", args: ["u/t/f", b, { contentType: "image/png", upsert: false }] });
});

test("put failure throws without the storage message or path", async () => {
  const { admin } = fakeAdmin({ error: { message: "secret u/t/f", statusCode: "409" } });
  const err = await supabaseFileStore(admin).put("u/t/f", new Uint8Array(), "image/png").catch((e: Error & { code?: string }) => e);
  expect(err).toBeInstanceOf(Error);
  expect((err as Error).message).not.toContain("u/t/f");
  expect((err as Error).message).not.toContain("secret");
  expect((err as { code?: string }).code).toBe("409");
});

test("get returns the bytes; a failure throws", async () => {
  const blob = new Blob([new Uint8Array([7, 8, 9])]);
  expect([...(await supabaseFileStore(fakeAdmin({ data: blob, error: null }).admin).get("p"))]).toEqual([7, 8, 9]);
  await expect(supabaseFileStore(fakeAdmin({ data: null, error: { message: "x" } }).admin).get("p")).rejects.toThrow();
});

test("remove skips an empty list and throws on failure", async () => {
  const ok = fakeAdmin({ error: null });
  await supabaseFileStore(ok.admin).remove([]);
  expect(ok.calls).toEqual([]);
  await supabaseFileStore(ok.admin).remove(["a", "b"]);
  expect(ok.calls[0]).toEqual({ op: "remove", args: [["a", "b"]] });
  await expect(supabaseFileStore(fakeAdmin({ error: { message: "x" } }).admin).remove(["a"])).rejects.toThrow();
});
