import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test } from "vitest";
import { getStudentProfile } from "./student-profile";

type Row = { display_name: string | null; timezone: string | null };
function stub(result: { data?: Row | null; error?: { message: string } | null }) {
  const calls: string[] = [];
  const builder = {
    select: (c: string) => (calls.push(`select:${c}`), builder),
    eq: (c: string, v: string) => (calls.push(`eq:${c}=${v}`), builder),
    maybeSingle: async () => ({ data: null, error: null, ...result }),
  };
  const client = { from: (t: string) => (calls.push(`from:${t}`), builder) } as unknown as SupabaseClient;
  return { client, calls };
}

test("returns the display name and time zone from one profiles query", async () => {
  const { client, calls } = stub({ data: { display_name: "Sam", timezone: "America/Denver" } });
  await expect(getStudentProfile(client, "u1")).resolves.toEqual({ displayName: "Sam", timeZone: "America/Denver" });
  expect(calls).toEqual(["from:profiles", "select:display_name, timezone", "eq:id=u1"]);
});
test("a null or invalid time zone and a missing row fall back to UTC and a null name", async () => {
  await expect(getStudentProfile(stub({ data: { display_name: null, timezone: null } }).client, "u1")).resolves.toEqual({
    displayName: null,
    timeZone: "UTC",
  });
  await expect(getStudentProfile(stub({ data: { display_name: "Sam", timezone: "Nope/Zone" } }).client, "u1")).resolves.toEqual({
    displayName: "Sam",
    timeZone: "UTC",
  });
  await expect(getStudentProfile(stub({ data: null }).client, "u1")).resolves.toEqual({ displayName: null, timeZone: "UTC" });
});
test("throws on a query error", async () => {
  await expect(getStudentProfile(stub({ error: { message: "boom" } }).client, "u1")).rejects.toThrow("boom");
});
