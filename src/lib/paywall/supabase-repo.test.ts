import type { SupabaseClient } from "@supabase/supabase-js";
import { supabasePaywallRepo } from "./supabase-repo";

function client(result: { data: unknown; error: { message: string } | null }) {
  const rpc = vi.fn(async () => result);
  return { rpc, admin: { rpc } as unknown as SupabaseClient };
}
const now = new Date("2026-12-03T10:00:00Z");

test("isPremium calls the RPC and returns the boolean", async () => {
  const { rpc, admin } = client({ data: true, error: null });
  expect(await supabasePaywallRepo(admin).isPremium("u")).toBe(true);
  expect(rpc).toHaveBeenCalledWith("is_premium", { p_user: "u" });
});

test("isPremium throws on RPC error and on non-boolean data", async () => {
  await expect(supabasePaywallRepo(client({ data: null, error: { message: "x" } }).admin).isPremium("u")).rejects.toThrow();
  await expect(supabasePaywallRepo(client({ data: null, error: null }).admin).isPremium("u")).rejects.toThrow();
});

test("consumeHelpUse maps snake_case row to camelCase with Date", async () => {
  const { rpc, admin } = client({
    data: [{ allowed: true, charged: true, remaining: 2, resets_at: "2026-12-04T00:00:00+00:00" }],
    error: null,
  });
  const r = await supabasePaywallRepo(admin).consumeHelpUse("u", "t", now);
  expect(r).toEqual({ allowed: true, charged: true, remaining: 2, resetsAt: new Date("2026-12-04T00:00:00Z") });
  expect(rpc).toHaveBeenCalledWith("consume_help_use", { p_user: "u", p_thread: "t", p_now: now.toISOString() });
});

test("consumeHelpUse keeps null remaining for premium", async () => {
  const { admin } = client({
    data: [{ allowed: true, charged: false, remaining: null, resets_at: "2026-12-04T00:00:00Z" }],
    error: null,
  });
  expect((await supabasePaywallRepo(admin).consumeHelpUse("u", "t", now)).remaining).toBeNull();
});

test("consumeHelpUse throws on RPC error, empty rows, or malformed row (never allowed)", async () => {
  for (const data of [null, [], [{ allowed: "yes" }]]) {
    await expect(supabasePaywallRepo(client({ data, error: null }).admin).consumeHelpUse("u", "t", now)).rejects.toThrow();
  }
  await expect(
    supabasePaywallRepo(client({ data: null, error: { message: "boom" } }).admin).consumeHelpUse("u", "t", now),
  ).rejects.toThrow("boom");
});

test("aiMessagesToday returns the count and throws on error", async () => {
  const { rpc, admin } = client({ data: 7, error: null });
  expect(await supabasePaywallRepo(admin).aiMessagesToday("u", now)).toBe(7);
  expect(rpc).toHaveBeenCalledWith("ai_messages_today", { p_user: "u", p_now: now.toISOString() });
  await expect(supabasePaywallRepo(client({ data: null, error: { message: "x" } }).admin).aiMessagesToday("u", now)).rejects.toThrow();
  await expect(supabasePaywallRepo(client({ data: "7", error: null }).admin).aiMessagesToday("u", now)).rejects.toThrow();
});
