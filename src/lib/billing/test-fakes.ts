import type Stripe from "stripe";
import type { BillingGateway, BillingRepo, SubscriptionRow, SubscriptionSnapshot } from "./types";

export type FakeCustomer = { id: string; email: string; userId: string };
export type FakeCheckoutSession = {
  id: string;
  url: string;
  customerId: string;
  userId: string;
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  metadata?: Record<string, string>;
};
export type FakePortalSession = { customerId: string; returnUrl: string };

export type FakeBillingState = {
  customers: FakeCustomer[];
  checkoutSessions: FakeCheckoutSession[];
  portalSessions: FakePortalSession[];
  /** Seed with partial rows; the repo fills the remaining columns with defaults. */
  subs: Map<string, Partial<SubscriptionRow>>;
  /** Subscriptions Stripe "knows about" for retrieveSubscription. */
  stripeSubscriptions: Map<string, SubscriptionSnapshot>;
  processedEvents: Map<string, string>;
};

export type FakeBilling = { repo: BillingRepo; gateway: BillingGateway; state: FakeBillingState };

function toRow(userId: string, p: Partial<SubscriptionRow>): SubscriptionRow {
  return {
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    status: null,
    priceId: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    payerEmail: null,
    duplicateSubscriptionIds: [],
    ...p,
    userId,
  };
}

/** In-memory BillingRepo + BillingGateway with deterministic ids (cus_1, cs_1, ...). */
export function makeFakeBilling(): FakeBilling {
  const state: FakeBillingState = {
    customers: [],
    checkoutSessions: [],
    portalSessions: [],
    subs: new Map(),
    stripeSubscriptions: new Map(),
    processedEvents: new Map(),
  };

  const patch = (userId: string, p: Partial<SubscriptionRow>) =>
    state.subs.set(userId, { ...state.subs.get(userId), ...p });

  const repo: BillingRepo = {
    async getSubscription(userId) {
      const s = state.subs.get(userId);
      return s ? toRow(userId, s) : null;
    },
    async getCustomerId(userId) {
      return state.subs.get(userId)?.stripeCustomerId ?? null;
    },
    async setCustomerId(userId, customerId) {
      patch(userId, { stripeCustomerId: customerId });
    },
    async findUserByCustomer(customerId) {
      for (const [userId, s] of state.subs) if (s.stripeCustomerId === customerId) return userId;
      return null;
    },
    async writeSubscription(userId, snap) {
      patch(userId, {
        stripeCustomerId: snap.customerId,
        stripeSubscriptionId: snap.id,
        status: snap.status,
        priceId: snap.priceId,
        currentPeriodEnd: snap.currentPeriodEnd,
        cancelAtPeriodEnd: snap.cancelAtPeriodEnd,
      });
    },
    async addDuplicate(userId, subscriptionId) {
      const existing = state.subs.get(userId)?.duplicateSubscriptionIds ?? [];
      if (!existing.includes(subscriptionId)) patch(userId, { duplicateSubscriptionIds: [...existing, subscriptionId] });
    },
    async setPayerEmail(userId, email) {
      patch(userId, { payerEmail: email });
    },
    async hasProcessedEvent(id) {
      return state.processedEvents.has(id);
    },
    async markEventProcessed(id, type) {
      state.processedEvents.set(id, type);
    },
  };

  const gateway: BillingGateway = {
    async createCustomer({ email, userId }) {
      const id = `cus_${state.customers.length + 1}`;
      state.customers.push({ id, email, userId });
      return id;
    },
    async updateCustomerEmail(customerId, email) {
      const c = state.customers.find((x) => x.id === customerId);
      if (c) c.email = email;
    },
    async createCheckoutSession(a) {
      const id = `cs_${state.checkoutSessions.length + 1}`;
      const url = `https://checkout.stripe.test/${id}`;
      state.checkoutSessions.push({ id, url, ...a });
      return { url };
    },
    async retrieveSubscription(id) {
      const snap = state.stripeSubscriptions.get(id);
      if (!snap) throw new Error(`fake: no subscription ${id}`);
      return snap;
    },
    async createPortalSession(a) {
      state.portalSessions.push(a);
      return { url: `https://portal.stripe.test/${a.customerId}` };
    },
    constructEvent(): Stripe.Event {
      throw new Error("fake: constructEvent is not implemented");
    },
  };

  return { repo, gateway, state };
}
