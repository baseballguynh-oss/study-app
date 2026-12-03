import type Stripe from "stripe";
import type { BillingGateway, BillingRepo, ParentLink, SubscriptionRow, SubscriptionSnapshot } from "./types";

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
  /** Claimed (in-flight or processed) event ids → type. */
  processedEvents: Map<string, string>;
  /** Number of retrieveSubscription calls. */
  retrieveCalls: number;
  /** Parent pay/manage links in creation order (ids pl_1, pl_2, ...). */
  parentLinks: ParentLink[];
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
export function makeFakeBilling(now: () => Date = () => new Date()): FakeBilling {
  const state: FakeBillingState = {
    customers: [],
    checkoutSessions: [],
    portalSessions: [],
    subs: new Map(),
    stripeSubscriptions: new Map(),
    processedEvents: new Map(),
    retrieveCalls: 0,
    parentLinks: [],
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
    async removeDuplicate(userId, subscriptionId) {
      const existing = state.subs.get(userId)?.duplicateSubscriptionIds;
      if (existing?.includes(subscriptionId))
        patch(userId, { duplicateSubscriptionIds: existing.filter((x) => x !== subscriptionId) });
    },
    async setPayerEmail(userId, email) {
      patch(userId, { payerEmail: email });
    },
    async claimEvent(id, type) {
      if (state.processedEvents.has(id)) return false;
      state.processedEvents.set(id, type);
      return true;
    },
    async releaseEvent(id) {
      state.processedEvents.delete(id);
    },
    async createParentLink(a) {
      if (state.parentLinks.some((l) => l.tokenHash === a.tokenHash)) throw new Error("fake: duplicate token_hash");
      const id = `pl_${state.parentLinks.length + 1}`;
      state.parentLinks.push({ id, ...a, usedAt: null, createdAt: now() });
      return id;
    },
    async findParentLinkByHash(hash) {
      const l = state.parentLinks.find((x) => x.tokenHash === hash);
      return l ? { ...l } : null;
    },
    async getParentLink(id) {
      const l = state.parentLinks.find((x) => x.id === id);
      return l ? { ...l } : null;
    },
    async markParentLinkUsed(id, at) {
      const l = state.parentLinks.find((x) => x.id === id);
      if (!l || l.usedAt) return false;
      l.usedAt = at;
      return true;
    },
    // Deliberately synchronous between the count and the push: this is the atomicity the real RPC provides.
    async createPayLinkIfAllowed(a) {
      const count = state.parentLinks.filter(
        (l) => l.userId === a.userId && l.kind === "pay" && l.createdAt >= a.since,
      ).length;
      if (count >= a.limit) return null;
      const id = `pl_${state.parentLinks.length + 1}`;
      state.parentLinks.push({
        id,
        userId: a.userId,
        kind: "pay",
        tokenHash: a.tokenHash,
        parentEmail: a.parentEmail,
        expiresAt: a.expiresAt,
        usedAt: null,
        createdAt: now(),
      });
      return id;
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
      state.retrieveCalls++;
      const snap = state.stripeSubscriptions.get(id);
      if (!snap) throw new Error(`fake: no subscription ${id}`);
      return snap;
    },
    async createPortalSession(a) {
      state.portalSessions.push(a);
      return { url: `https://portal.stripe.test/${a.customerId}` };
    },
    /** Returns the JSON-parsed body when signature === "valid"; throws otherwise. */
    constructEvent(rawBody, signature): Stripe.Event {
      if (signature !== "valid") throw new Error("fake: invalid signature");
      return JSON.parse(rawBody) as Stripe.Event;
    },
  };

  return { repo, gateway, state };
}
