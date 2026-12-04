import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test } from "vitest";
import { getStudentTimeZone } from "./student-time-zone";

function stub(result: { data?: { timezone: string | null } | null; error?: { message: string } | null }) {
  const calls: string[] = [];
  const builder = {
    select: (c: string) => (calls.push(`select:${c}`), builder),
    eq: (c: string, v: string) => (calls.push(`eq:${c}=${v}`), builder),
    maybeSingle: async () => ({ data: null, error: null, ...result }),
  };
  const client = { from: (t: string) => (calls.push(`from:${t}`), builder) } as unknown as SupabaseClient;
  return { client, calls };
}

test("returns the profile's timezone", async () => {
  const { client, calls } = stub({ data: { timezone: "America/Denver" } });
  await expect(getStudentTimeZone(client, "u1")).resolves.toBe("America/Denver");
  expect(calls).toEqual(["from:profiles", "select:timezone", "eq:id=u1"]);
});
test("null timezone or missing row falls back to UTC", async () => {
  await expect(getStudentTimeZone(stub({ data: { timezone: null } }).client, "u1")).resolves.toBe("UTC");
  await expect(getStudentTimeZone(stub({ data: null }).client, "u1")).resolves.toBe("UTC");
});
test("throws on a query error", async () => {
  await expect(getStudentTimeZone(stub({ error: { message: "boom" } }).client, "u1")).rejects.toThrow("boom");
});
