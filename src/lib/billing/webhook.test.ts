import { beforeEach, expect, test, vi } from "vitest";
import { isPremiumStatus } from "./entitlement";
import { makeFakeBilling, type FakeBilling } from "./test-fakes";
import type { SubscriptionRow, SubscriptionSnapshot } from "./types";
import { handleStripeWebhook } from "./webhook";

let f: FakeBilling;
beforeEach(() => {
  f = makeFakeBilling();
});

let n = 0;
function evt(type: string, object: object, id = `evt_${++n}`): string {
  return JSON.stringify({ id, type, data: { object } });
}
function snap(o: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot {
  return {
    id: "sub_1",
    customerId: "cus_1",
    status: "active",
    priceId: "price_1",
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    userIdFromMetadata: null,
    ...o,
  };
}
function row(o: Partial<SubscriptionRow>): Partial<SubscriptionRow> {
  return { stripeCustomerId: "cus_1", duplicateSubscriptionIds: [], ...o };
}
function handle(
  fx: FakeBilling,
  body: string,
  sig: string | null = "valid",
  extra: Partial<Parameters<typeof handleStripeWebhook>[0]> = {},
) {
  return handleStripeWebhook({ repo: fx.repo, gateway: fx.gateway, log: () => {}, ...extra }, body, sig);
}

test("missing or bad signature → 400, nothing written", async () => {
  expect((await handle(f, evt("invoice.paid", {}), null)).status).toBe(400);
  expect((await handle(f, evt("invoice.paid", {}), "bad")).status).toBe(400);
  expect(f.state.subs.size).toBe(0);
  expect(f.state.processedEvents.size).toBe(0);
});

test("checkout.session.completed links customer and writes current subscription", async () => {
  f.state.stripeSubscriptions.set("sub_1", snap({ status: "active", customerId: "cus_1" }));
  const r = await handle(
    f,
    evt("checkout.session.completed", { client_reference_id: "u1", customer: "cus_1", subscription: "sub_1", metadata: {} }),
  );
  expect(r.status).toBe(200);
  expect(await f.repo.getCustomerId("u1")).toBe("cus_1");
  expect(f.state.subs.get("u1")).toMatchObject({ status: "active", stripeSubscriptionId: "sub_1" });
});

test.each(["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"])(
  "%s re-fetches from Stripe instead of trusting the payload",
  async (type) => {
    await f.repo.setCustomerId("u1", "cus_1");
    f.state.stripeSubscriptions.set("sub_1", snap({ status: "canceled", customerId: "cus_1" }));
    await handle(f, evt(type, { id: "sub_1", customer: "cus_1", status: "active" }));
    expect(f.state.subs.get("u1")!.status).toBe("canceled");
  },
);

test.each(["invoice.paid", "invoice.payment_failed"])("%s syncs the invoice's subscription", async (type) => {
  await f.repo.setCustomerId("u1", "cus_1");
  f.state.stripeSubscriptions.set(
    "sub_1",
    snap({ status: type === "invoice.paid" ? "active" : "past_due", customerId: "cus_1" }),
  );
  await handle(f, evt(type, { customer: "cus_1", parent: { subscription_details: { subscription: "sub_1" } } }));
  expect(isPremiumStatus(f.state.subs.get("u1")!.status)).toBe(true);
});

test("invoice without a subscription is ignored with 200", async () => {
  const r = await handle(f, evt("invoice.paid", { customer: "cus_1", parent: null }));
  expect(r.status).toBe(200);
  expect(f.state.retrieveCalls).toBe(0);
});

test("duplicate event id → 200, processed once", async () => {
  const e = evt("customer.subscription.updated", { id: "sub_1", customer: "cus_1" }, "evt_same");
  await f.repo.setCustomerId("u1", "cus_1");
  f.state.stripeSubscriptions.set("sub_1", snap({ customerId: "cus_1" }));
  expect((await handle(f, e)).status).toBe(200);
  expect((await handle(f, e)).status).toBe(200);
  expect(f.state.retrieveCalls).toBe(1);
});

test("subscription event before checkout.session.completed resolves user from metadata", async () => {
  f.state.stripeSubscriptions.set(
    "sub_1",
    snap({ status: "active", customerId: "cus_9", userIdFromMetadata: "u1" }),
  );
  await handle(f, evt("customer.subscription.created", { id: "sub_1", customer: "cus_9" }));
  expect(f.state.subs.get("u1")!.status).toBe("active");
  expect(await f.repo.getCustomerId("u1")).toBe("cus_9");
});

test("unknown customer with no metadata → 200, logged, nothing written", async () => {
  f.state.stripeSubscriptions.set("sub_1", snap({ customerId: "cus_404" }));
  const log = vi.fn();
  const r = await handle(f, evt("customer.subscription.updated", { id: "sub_1", customer: "cus_404" }), "valid", { log });
  expect(r.status).toBe(200);
  expect(f.state.subs.size).toBe(0);
  expect(log).toHaveBeenCalledWith("unknown_customer", expect.anything());
});

test("second premium subscription for same user is flagged, first kept", async () => {
  f.state.subs.set("u1", row({ stripeSubscriptionId: "sub_1", status: "active" }));
  f.state.stripeSubscriptions.set("sub_2", snap({ id: "sub_2", status: "active", customerId: "cus_1" }));
  await handle(f, evt("customer.subscription.created", { id: "sub_2", customer: "cus_1" }));
  expect(f.state.subs.get("u1")).toMatchObject({ stripeSubscriptionId: "sub_1", duplicateSubscriptionIds: ["sub_2"] });
});

test("a canceled subscription replaced by a new active one is not a duplicate", async () => {
  f.state.subs.set("u1", row({ stripeSubscriptionId: "sub_1", status: "canceled" }));
  f.state.stripeSubscriptions.set("sub_2", snap({ id: "sub_2", status: "active", customerId: "cus_1" }));
  await handle(f, evt("customer.subscription.created", { id: "sub_2", customer: "cus_1" }));
  expect(f.state.subs.get("u1")).toMatchObject({
    stripeSubscriptionId: "sub_2",
    status: "active",
    duplicateSubscriptionIds: [],
  });
});

test("new subscription after a cancelled one replaces it", async () => {
  f.state.subs.set("u1", row({ stripeSubscriptionId: "sub_1", status: "canceled", duplicateSubscriptionIds: ["sub_2"] }));
  f.state.stripeSubscriptions.set("sub_2", snap({ id: "sub_2", status: "trialing", customerId: "cus_1" }));
  await handle(f, evt("customer.subscription.updated", { id: "sub_2", customer: "cus_1" }));
  expect(f.state.subs.get("u1")).toMatchObject({
    stripeSubscriptionId: "sub_2",
    status: "trialing",
    duplicateSubscriptionIds: [],
  });
});

test("cancelling the flagged duplicate keeps the student premium", async () => {
  f.state.subs.set("u1", row({ stripeSubscriptionId: "sub_1", status: "active", duplicateSubscriptionIds: ["sub_2"] }));
  f.state.stripeSubscriptions.set("sub_2", snap({ id: "sub_2", status: "canceled", customerId: "cus_1" }));
  await handle(f, evt("customer.subscription.deleted", { id: "sub_2", customer: "cus_1" }));
  expect(f.state.subs.get("u1")).toMatchObject({
    stripeSubscriptionId: "sub_1",
    status: "active",
    duplicateSubscriptionIds: [],
  });
});

test("late event for an old cancelled subscription changes nothing", async () => {
  f.state.subs.set("u1", row({ stripeSubscriptionId: "sub_2", status: "active" }));
  f.state.stripeSubscriptions.set("sub_1", snap({ id: "sub_1", status: "canceled", customerId: "cus_1" }));
  await handle(f, evt("customer.subscription.deleted", { id: "sub_1", customer: "cus_1" }));
  expect(f.state.subs.get("u1")).toMatchObject({
    stripeSubscriptionId: "sub_2",
    status: "active",
    duplicateSubscriptionIds: [],
  });
});

test("stored subscription ends while a duplicate is active → duplicate promoted, student stays premium", async () => {
  f.state.subs.set("u1", row({ stripeSubscriptionId: "sub_1", status: "active", duplicateSubscriptionIds: ["sub_2"] }));
  f.state.stripeSubscriptions.set("sub_1", snap({ id: "sub_1", status: "canceled", customerId: "cus_1" }));
  f.state.stripeSubscriptions.set("sub_2", snap({ id: "sub_2", status: "active", customerId: "cus_1" }));
  await handle(f, evt("customer.subscription.deleted", { id: "sub_1", customer: "cus_1" }));
  const s = f.state.subs.get("u1")!;
  expect(s).toMatchObject({ stripeSubscriptionId: "sub_2", status: "active", duplicateSubscriptionIds: [] });
  expect(isPremiumStatus(s.status)).toBe(true);
});

test("ended stored subscription with only dead duplicates stays ended", async () => {
  f.state.subs.set("u1", row({ stripeSubscriptionId: "sub_1", status: "active", duplicateSubscriptionIds: ["sub_2"] }));
  f.state.stripeSubscriptions.set("sub_1", snap({ id: "sub_1", status: "canceled", customerId: "cus_1" }));
  f.state.stripeSubscriptions.set("sub_2", snap({ id: "sub_2", status: "canceled", customerId: "cus_1" }));
  await handle(f, evt("customer.subscription.deleted", { id: "sub_1", customer: "cus_1" }));
  expect(f.state.subs.get("u1")).toMatchObject({ stripeSubscriptionId: "sub_1", status: "canceled" });
});

test("internal failure → 500 and the claim is released (Stripe retries)", async () => {
  f.gateway.retrieveSubscription = async () => {
    throw new Error("stripe down");
  };
  await f.repo.setCustomerId("u1", "cus_1");
  const e = evt("customer.subscription.updated", { id: "sub_1", customer: "cus_1" }, "evt_x");
  expect((await handle(f, e)).status).toBe(500);
  expect(f.state.processedEvents.has("evt_x")).toBe(false);
  expect(await f.repo.claimEvent("evt_x", "t")).toBe(true);
});

test("a retry after a failure is processed", async () => {
  await f.repo.setCustomerId("u1", "cus_1");
  f.state.stripeSubscriptions.set("sub_1", snap());
  const real = f.gateway.retrieveSubscription;
  f.gateway.retrieveSubscription = async () => {
    throw new Error("stripe down");
  };
  const e = evt("customer.subscription.updated", { id: "sub_1", customer: "cus_1" }, "evt_retry");
  expect((await handle(f, e)).status).toBe(500);
  f.gateway.retrieveSubscription = real;
  expect((await handle(f, e)).status).toBe(200);
  expect(f.state.subs.get("u1")!.status).toBe("active");
});

test("if releasing the claim also fails, still 500", async () => {
  f.gateway.retrieveSubscription = async () => {
    throw new Error("stripe down");
  };
  f.repo.releaseEvent = async () => {
    throw new Error("db down");
  };
  await f.repo.setCustomerId("u1", "cus_1");
  expect((await handle(f, evt("customer.subscription.updated", { id: "sub_1", customer: "cus_1" }))).status).toBe(500);
});

test("claim failure → 500", async () => {
  f.repo.claimEvent = async () => {
    throw new Error("db down");
  };
  expect((await handle(f, evt("customer.created", {}))).status).toBe(500);
});

test("logs never contain the body, signature or secrets", async () => {
  const log = vi.fn();
  f.gateway.retrieveSubscription = async () => {
    throw new Error("stripe down");
  };
  await f.repo.setCustomerId("u1", "cus_1");
  const body = evt("customer.subscription.updated", { id: "sub_1", customer: "cus_1", secret_marker: "SHHH" }, "evt_log");
  await handle(f, body, "valid", { log });
  await handle(f, body, "bad-signature-value", { log });
  const logged = JSON.stringify(log.mock.calls);
  expect(logged).toContain("evt_log");
  expect(logged).not.toContain("SHHH");
  expect(logged).not.toContain("bad-signature-value");
});

test("parent checkout completion calls onParentCheckoutCompleted", async () => {
  f.state.stripeSubscriptions.set("sub_1", snap());
  const spy = vi.fn(async () => {});
  await handle(
    f,
    evt("checkout.session.completed", {
      client_reference_id: "u1",
      customer: "cus_1",
      subscription: "sub_1",
      metadata: { parent_link_id: "pl_1" },
    }),
    "valid",
    { onParentCheckoutCompleted: spy },
  );
  expect(spy).toHaveBeenCalledWith({ parentLinkId: "pl_1", userId: "u1" });
});

test("a failing onParentCheckoutCompleted → 500 and claim released", async () => {
  f.state.stripeSubscriptions.set("sub_1", snap());
  const r = await handle(
    f,
    evt(
      "checkout.session.completed",
      { client_reference_id: "u1", customer: "cus_1", subscription: "sub_1", metadata: { parent_link_id: "pl_1" } },
      "evt_pl",
    ),
    "valid",
    {
      onParentCheckoutCompleted: async () => {
        throw new Error("boom");
      },
    },
  );
  expect(r.status).toBe(500);
  expect(f.state.processedEvents.has("evt_pl")).toBe(false);
});

test("checkout.session.completed without a subscription or user is ignored with 200", async () => {
  expect((await handle(f, evt("checkout.session.completed", { customer: "cus_1", subscription: null }))).status).toBe(200);
  expect(f.state.subs.size).toBe(0);
});

test("unhandled event types → 200 and marked processed", async () => {
  const r = await handle(f, evt("customer.created", {}, "evt_cc"));
  expect(r.status).toBe(200);
  expect(f.state.processedEvents.get("evt_cc")).toBe("customer.created");
});

test("parent checkout with an unknown customer still calls the callback with client_reference_id", async () => {
  f.state.stripeSubscriptions.set("sub_1", snap({ customerId: "cus_unknown" }));
  const spy = vi.fn(async () => {});
  const r = await handle(
    f,
    evt("checkout.session.completed", {
      client_reference_id: "u1",
      customer: "cus_unknown",
      subscription: "sub_1",
      metadata: { parent_link_id: "pl_1" },
    }),
    "valid",
    { onParentCheckoutCompleted: spy },
  );
  expect(r.status).toBe(200);
  expect(spy).toHaveBeenCalledWith({ parentLinkId: "pl_1", userId: "u1" });
});

test("a duplicate on a different customer does not overwrite the stored customer id", async () => {
  f.state.subs.set("u1", row({ stripeSubscriptionId: "sub_1", status: "active", stripeCustomerId: "cus_1" }));
  f.state.stripeSubscriptions.set(
    "sub_2",
    snap({ id: "sub_2", status: "active", customerId: "cus_2", userIdFromMetadata: "u1" }),
  );
  await handle(f, evt("customer.subscription.created", { id: "sub_2", customer: "cus_2" }));
  expect(f.state.subs.get("u1")).toMatchObject({
    stripeCustomerId: "cus_1",
    stripeSubscriptionId: "sub_1",
    duplicateSubscriptionIds: ["sub_2"],
  });
});

test("a flagged duplicate is logged with ids only", async () => {
  f.state.subs.set("u1", row({ stripeSubscriptionId: "sub_1", status: "active" }));
  f.state.stripeSubscriptions.set("sub_2", snap({ id: "sub_2", status: "active", customerId: "cus_1" }));
  const log = vi.fn();
  await handle(f, evt("customer.subscription.created", { id: "sub_2", customer: "cus_1" }, "evt_dup"), "valid", { log });
  expect(log).toHaveBeenCalledWith("duplicate_subscription_needs_refund", {
    eventId: "evt_dup",
    subscriptionId: "sub_2",
    userId: "u1",
  });
});

test("parent checkout whose subscription became a duplicate skips the parent callback", async () => {
  f.state.subs.set("u1", row({ stripeSubscriptionId: "sub_1", status: "active" }));
  f.state.stripeSubscriptions.set("sub_2", snap({ id: "sub_2", status: "active", customerId: "cus_1" }));
  const spy = vi.fn(async () => {});
  const log = vi.fn();
  const r = await handle(
    f,
    evt("checkout.session.completed", {
      client_reference_id: "u1",
      customer: "cus_1",
      subscription: "sub_2",
      metadata: { parent_link_id: "pl_1" },
    }),
    "valid",
    { onParentCheckoutCompleted: spy, log },
  );
  expect(r.status).toBe(200);
  expect(spy).not.toHaveBeenCalled();
  expect(log).toHaveBeenCalledWith("parent_checkout_duplicate_subscription", expect.objectContaining({ subscriptionId: "sub_2", userId: "u1" }));
});
