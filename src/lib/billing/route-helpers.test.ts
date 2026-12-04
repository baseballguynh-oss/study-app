import { afterEach, expect, test, vi } from "vitest";
import { withBillingAccess } from "./route-helpers";
import type { UserAccess } from "@/lib/supabase/server";

afterEach(() => vi.restoreAllMocks());

const ok = async (): Promise<Response> => Response.json({ fine: true });

test("signed out: 401 and handler not called", async () => {
  const handler = vi.fn<(userId: string) => Promise<Response>>(ok);
  const res = await withBillingAccess("billing/test", handler, { getUserAccess: async () => ({ kind: "signed_out" }) });
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ code: "SIGNED_OUT" });
  expect(handler).not.toHaveBeenCalled();
});

test("not onboarded: 403 and handler not called", async () => {
  const handler = vi.fn<(userId: string) => Promise<Response>>(ok);
  const res = await withBillingAccess("billing/test", handler, { getUserAccess: async () => ({ kind: "not_onboarded", userId: "u1" }) });
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ code: "ONBOARDING_REQUIRED" });
  expect(handler).not.toHaveBeenCalled();
});

test("getUserAccess throws: 503 BILLING_UNAVAILABLE", async () => {
  const handler = vi.fn<(userId: string) => Promise<Response>>(ok);
  const res = await withBillingAccess("billing/test", handler, {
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
    "billing/test",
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
  const res = await withBillingAccess("billing/test", handler, { getUserAccess: async () => ({ kind: "ok", userId: "u1" }) });
  expect(handler).toHaveBeenCalledWith("u1");
  expect(await res.json()).toEqual({ userId: "u1" });
});

test("a thrown error is logged with the route and error name only (no message, no request data)", async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  const res = await withBillingAccess(
    "billing/portal",
    async () => {
      throw new RangeError("customer mom@example.com token abc");
    },
    { getUserAccess: async () => ({ kind: "ok", userId: "u1" }) },
  );
  expect(res.status).toBe(503);
  expect(spy).toHaveBeenCalledTimes(1);
  expect(spy.mock.calls[0]).toEqual(["[route-error]", { route: "billing/portal", name: "RangeError" }]);
});

test("an auth outage is logged too", async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  await withBillingAccess("billing/status", ok, {
    getUserAccess: async (): Promise<UserAccess> => {
      throw new Error("auth outage");
    },
  });
  expect(spy.mock.calls).toEqual([["[route-error]", { route: "billing/status", name: "Error" }]]);
});

test("Next.js control-flow errors (redirect, prerender bail-out) are rethrown, not logged as failures", async () => {
  const { redirect } = await import("next/navigation");
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(
    withBillingAccess("billing/status", async () => redirect("/login"), {
      getUserAccess: async () => ({ kind: "ok", userId: "u1" }),
    }),
  ).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
  expect(spy).not.toHaveBeenCalled();
});
