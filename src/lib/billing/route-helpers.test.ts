import { expect, test, vi } from "vitest";
import { withBillingAccess } from "./route-helpers";
import type { UserAccess } from "@/lib/supabase/server";

const ok = async (): Promise<Response> => Response.json({ fine: true });

test("signed out: 401 and handler not called", async () => {
  const handler = vi.fn<(userId: string) => Promise<Response>>(ok);
  const res = await withBillingAccess(handler, { getUserAccess: async () => ({ kind: "signed_out" }) });
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ code: "SIGNED_OUT" });
  expect(handler).not.toHaveBeenCalled();
});

test("not onboarded: 403 and handler not called", async () => {
  const handler = vi.fn<(userId: string) => Promise<Response>>(ok);
  const res = await withBillingAccess(handler, { getUserAccess: async () => ({ kind: "not_onboarded", userId: "u1" }) });
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ code: "ONBOARDING_REQUIRED" });
  expect(handler).not.toHaveBeenCalled();
});

test("getUserAccess throws: 503 BILLING_UNAVAILABLE", async () => {
  const handler = vi.fn<(userId: string) => Promise<Response>>(ok);
  const res = await withBillingAccess(handler, {
    getUserAccess: async (): Promise<UserAccess> => {
      throw new Error("auth outage");
    },
  });
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ code: "BILLING_UNAVAILABLE" });
  expect(handler).not.toHaveBeenCalled();
});

test("handler throws: 503 BILLING_UNAVAILABLE", async () => {
  const res = await withBillingAccess(
    async () => {
      throw new Error("stripe down");
    },
    { getUserAccess: async () => ({ kind: "ok", userId: "u1" }) },
  );
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ code: "BILLING_UNAVAILABLE" });
});

test("ok: handler called with the userId and its response returned", async () => {
  const handler = vi.fn(async (userId: string) => Response.json({ userId }));
  const res = await withBillingAccess(handler, { getUserAccess: async () => ({ kind: "ok", userId: "u1" }) });
  expect(handler).toHaveBeenCalledWith("u1");
  expect(await res.json()).toEqual({ userId: "u1" });
});
