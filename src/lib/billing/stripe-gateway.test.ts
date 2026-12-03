import Stripe from "stripe";
import { expect, test } from "vitest";
import { stripeGateway, toSnapshot } from "./stripe-gateway";

// No network: the client is only used for webhooks.generateTestHeaderString / constructEvent.
const stripe = new Stripe("sk_test_dummy");

function subFixture(o: {
  itemPeriodEnd?: number;
  metadata?: Record<string, string>;
  customer?: string | { id: string };
  noItems?: boolean;
  cancelAtPeriodEnd?: boolean;
}): Stripe.Subscription {
  return {
    id: "sub_1",
    object: "subscription",
    status: "active",
    customer: o.customer ?? "cus_1",
    cancel_at_period_end: o.cancelAtPeriodEnd ?? false,
    metadata: o.metadata ?? {},
    items: {
      object: "list",
      has_more: false,
      url: "/v1/subscription_items",
      data: o.noItems
        ? []
        : [{ id: "si_1", object: "subscription_item", current_period_end: o.itemPeriodEnd ?? 0, price: { id: "price_123" } }],
    },
  } as unknown as Stripe.Subscription;
}

test("constructEvent verifies a correctly signed payload", () => {
  const payload = JSON.stringify({ id: "evt_1", object: "event", type: "invoice.paid", data: { object: {} } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_test" });
  expect(stripeGateway(stripe, "whsec_test").constructEvent(payload, header).id).toBe("evt_1");
});

test("constructEvent rejects a bad signature", () => {
  expect(() => stripeGateway(stripe, "whsec_test").constructEvent("{}", "t=1,v1=bad")).toThrow();
});

test("toSnapshot reads period end from the first subscription item", () => {
  expect(toSnapshot(subFixture({ itemPeriodEnd: 1767225600, metadata: { user_id: "u1" } }))).toEqual({
    id: "sub_1",
    customerId: "cus_1",
    status: "active",
    priceId: "price_123",
    currentPeriodEnd: new Date(1767225600 * 1000),
    cancelAtPeriodEnd: false,
    userIdFromMetadata: "u1",
  });
});

test("toSnapshot handles expanded customer, missing items and missing metadata", () => {
  const s = toSnapshot(subFixture({ customer: { id: "cus_7" }, noItems: true, cancelAtPeriodEnd: true }));
  expect(s).toMatchObject({
    customerId: "cus_7",
    priceId: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: true,
    userIdFromMetadata: null,
  });
});

test("createCheckoutSession sends the parameters the webhook's user resolution depends on", async () => {
  const calls: Stripe.Checkout.SessionCreateParams[] = [];
  const stub = {
    checkout: {
      sessions: {
        create: async (params: Stripe.Checkout.SessionCreateParams) => {
          calls.push(params);
          return { url: "https://checkout.stripe.test/cs_1" };
        },
      },
    },
  } as unknown as Stripe;
  const out = await stripeGateway(stub, "whsec_test").createCheckoutSession({
    customerId: "cus_1",
    userId: "u1",
    priceId: "price_1",
    successUrl: "https://app.test/ok",
    cancelUrl: "https://app.test/no",
    metadata: { parent_link_id: "pl_1" },
  });
  expect(out.url).toBe("https://checkout.stripe.test/cs_1");
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    mode: "subscription",
    customer: "cus_1",
    client_reference_id: "u1",
    subscription_data: { metadata: { user_id: "u1" } },
    metadata: { user_id: "u1", parent_link_id: "pl_1" },
  });
});
