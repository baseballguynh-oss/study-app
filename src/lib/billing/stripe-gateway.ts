import type Stripe from "stripe";
import type { BillingGateway, SubscriptionSnapshot } from "./types";

/** Maps a Stripe subscription to our snapshot. In current API versions current_period_end lives on subscription items. */
export function toSnapshot(sub: Stripe.Subscription): SubscriptionSnapshot {
  const item = sub.items.data[0];
  return {
    id: sub.id,
    customerId: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
    status: sub.status,
    priceId: item?.price.id ?? null,
    currentPeriodEnd: item ? new Date(item.current_period_end * 1000) : null,
    cancelAtPeriodEnd: sub.cancel_at_period_end,
    userIdFromMetadata: sub.metadata?.user_id ?? null,
  };
}

export function stripeGateway(stripe: Stripe, webhookSecret: string): BillingGateway {
  return {
    async createCustomer({ email, userId }) {
      const c = await stripe.customers.create({ email, metadata: { user_id: userId } });
      return c.id;
    },
    async updateCustomerEmail(customerId, email) {
      await stripe.customers.update(customerId, { email });
    },
    async createCheckoutSession(a) {
      const s = await stripe.checkout.sessions.create({
        mode: "subscription",
        customer: a.customerId,
        client_reference_id: a.userId,
        line_items: [{ price: a.priceId, quantity: 1 }],
        subscription_data: { metadata: { user_id: a.userId } },
        metadata: { ...a.metadata, user_id: a.userId },
        allow_promotion_codes: false,
        success_url: a.successUrl,
        cancel_url: a.cancelUrl,
      });
      if (!s.url) throw new Error("Stripe returned a Checkout session without a url");
      return { url: s.url };
    },
    async retrieveSubscription(id) {
      return toSnapshot(await stripe.subscriptions.retrieve(id));
    },
    async createPortalSession(a) {
      const s = await stripe.billingPortal.sessions.create({ customer: a.customerId, return_url: a.returnUrl });
      return { url: s.url };
    },
    constructEvent(rawBody, signature) {
      return stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
    },
  };
}
