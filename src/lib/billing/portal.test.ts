import { expect, test } from "vitest";
import { billingStatusFrom, openPortal } from "./portal";
import { makeFakeBilling, type FakeBilling } from "./test-fakes";

const deps = (f: FakeBilling) => ({ repo: f.repo, gateway: f.gateway, appUrl: "http://localhost:3000" });

test("openPortal with no customer → no_customer", async () => {
  const f = makeFakeBilling();
  expect(await openPortal(deps(f), "u1")).toEqual({ kind: "no_customer" });
  expect(f.state.portalSessions).toHaveLength(0);
});

test("openPortal returns portal url with settings return url", async () => {
  const f = makeFakeBilling();
  await f.repo.setCustomerId("u1", "cus_9");
  const r = await openPortal(deps(f), "u1");
  expect(r).toEqual({ url: "https://portal.stripe.test/cus_9" });
  expect(f.state.portalSessions[0]).toEqual({ customerId: "cus_9", returnUrl: "http://localhost:3000/settings/billing" });
});

test("billingStatusFrom maps a null row to a free status", () => {
  expect(billingStatusFrom(null)).toEqual({
    premium: false,
    status: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    paidByParent: false,
  });
});

test("billingStatusFrom maps an active parent-paid row", async () => {
  const f = makeFakeBilling();
  f.state.subs.set("u1", {
    status: "active",
    currentPeriodEnd: new Date("2027-01-01T00:00:00.000Z"),
    cancelAtPeriodEnd: true,
    payerEmail: "p@x.com",
  });
  expect(billingStatusFrom(await f.repo.getSubscription("u1"))).toEqual({
    premium: true,
    status: "active",
    currentPeriodEnd: "2027-01-01T00:00:00.000Z",
    cancelAtPeriodEnd: true,
    paidByParent: true,
  });
});

test("billingStatusFrom: canceled status is not premium, no payer is not parent-paid", async () => {
  const f = makeFakeBilling();
  f.state.subs.set("u1", { status: "canceled" });
  expect(billingStatusFrom(await f.repo.getSubscription("u1"))).toMatchObject({
    premium: false,
    status: "canceled",
    currentPeriodEnd: null,
    paidByParent: false,
  });
});
