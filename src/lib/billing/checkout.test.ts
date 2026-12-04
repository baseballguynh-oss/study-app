import { expect, test } from "vitest";
import { checkoutResponse, startCheckout } from "./checkout";
import { makeFakeBilling, type FakeBilling } from "./test-fakes";

const deps = (f: FakeBilling) => ({ repo: f.repo, gateway: f.gateway, priceId: "price_123", appUrl: "http://localhost:3000" });

test("creates a customer on first checkout and stores it", async () => {
  const f = makeFakeBilling();
  const r = await startCheckout(deps(f), { userId: "u1", email: "s@x.com" });
  expect(r).toEqual({ kind: "redirect", url: expect.stringContaining("checkout") });
  expect(f.state.customers).toEqual([{ id: "cus_1", email: "s@x.com", userId: "u1" }]);
  expect(await f.repo.getCustomerId("u1")).toBe("cus_1");
});

test("reuses the existing customer", async () => {
  const f = makeFakeBilling();
  await startCheckout(deps(f), { userId: "u1", email: "s@x.com" });
  await startCheckout(deps(f), { userId: "u1", email: "s@x.com" });
  expect(f.state.customers).toHaveLength(1);
  expect(f.state.checkoutSessions).toHaveLength(2);
  expect(f.state.checkoutSessions[1].customerId).toBe("cus_1");
});

test("session carries user id for webhooks and correct URLs", async () => {
  const f = makeFakeBilling();
  await startCheckout(deps(f), { userId: "u1", email: "s@x.com" });
  expect(f.state.checkoutSessions[0]).toMatchObject({
    userId: "u1",
    priceId: "price_123",
    successUrl: "http://localhost:3000/billing/success?session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "http://localhost:3000/dashboard?checkout=canceled",
  });
});

test("already premium: no session created", async () => {
  const f = makeFakeBilling();
  f.state.subs.set("u1", { status: "past_due" });
  expect(await startCheckout(deps(f), { userId: "u1", email: "s@x.com" })).toEqual({ kind: "already_premium" });
  expect(f.state.checkoutSessions).toHaveLength(0);
});

test("a canceled subscription may check out again", async () => {
  const f = makeFakeBilling();
  f.state.subs.set("u1", { status: "canceled", stripeCustomerId: "cus_9" });
  const r = await startCheckout(deps(f), { userId: "u1", email: "s@x.com" });
  expect(r.kind).toBe("redirect");
  expect(f.state.checkoutSessions[0].customerId).toBe("cus_9");
});

test("parent payer: billing email set to parent, link id in metadata", async () => {
  const f = makeFakeBilling();
  await startCheckout(deps(f), { userId: "u1", email: "s@x.com", payer: { email: "p@x.com", parentLinkId: "pl_1" } });
  expect(f.state.customers[0].email).toBe("p@x.com");
  expect(f.state.checkoutSessions[0].metadata).toEqual({ parent_link_id: "pl_1" });
});

test("parent payer on an existing customer updates the customer email", async () => {
  const f = makeFakeBilling();
  await startCheckout(deps(f), { userId: "u1", email: "s@x.com" });
  await startCheckout(deps(f), { userId: "u1", email: "s@x.com", payer: { email: "p@x.com", parentLinkId: "pl_1" } });
  expect(f.state.customers).toHaveLength(1);
  expect(f.state.customers[0].email).toBe("p@x.com");
});

test("checkoutResponse: 200 with url", async () => {
  const f = makeFakeBilling();
  const res = await checkoutResponse(deps(f), "u1", "s@x.com");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ url: expect.stringContaining("checkout") });
});

test("checkoutResponse: 409 ALREADY_PREMIUM", async () => {
  const f = makeFakeBilling();
  f.state.subs.set("u1", { status: "active" });
  const res = await checkoutResponse(deps(f), "u1", "s@x.com");
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ code: "ALREADY_PREMIUM" });
});

test.each([null, undefined, ""])("checkoutResponse: 400 EMAIL_REQUIRED for email %j, no customer created", async (email) => {
  const f = makeFakeBilling();
  const res = await checkoutResponse(deps(f), "u1", email);
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ code: "EMAIL_REQUIRED" });
  expect(f.state.customers).toHaveLength(0);
});

test("student checkout uses the student success and cancel URLs", async () => {
  const f = makeFakeBilling();
  await startCheckout(deps(f), { userId: "u1", email: "s@x.com" });
  expect(f.state.checkoutSessions[0]).toMatchObject({
    successUrl: "http://localhost:3000/billing/success?session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "http://localhost:3000/dashboard?checkout=canceled",
  });
});

test("parent payer is sent to the public /pay/thanks and /pay/canceled pages", async () => {
  const f = makeFakeBilling();
  await startCheckout(deps(f), { userId: "u1", email: "s@x.com", payer: { email: "p@x.com", parentLinkId: "pl_1" } });
  expect(f.state.checkoutSessions[0]).toMatchObject({
    successUrl: "http://localhost:3000/pay/thanks",
    cancelUrl: "http://localhost:3000/pay/canceled",
  });
});
