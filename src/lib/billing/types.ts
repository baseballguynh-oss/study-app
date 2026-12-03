import type Stripe from "stripe";

export type SubscriptionSnapshot = {
  id: string;
  customerId: string;
  status: string;
  priceId: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  userIdFromMetadata: string | null;
};

export type SubscriptionRow = {
  userId: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  status: string | null;
  priceId: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  payerEmail: string | null;
  duplicateSubscriptionIds: string[];
};

export type ParentLinkKind = "pay" | "manage";

export type ParentLink = {
  id: string;
  userId: string;
  kind: ParentLinkKind;
  tokenHash: string;
  parentEmail: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
};

export interface BillingGateway {
  createCustomer(a: { email: string; userId: string }): Promise<string>;
  updateCustomerEmail(customerId: string, email: string): Promise<void>;
  createCheckoutSession(a: {
    customerId: string;
    userId: string;
    priceId: string;
    successUrl: string;
    cancelUrl: string;
    metadata?: Record<string, string>;
  }): Promise<{ url: string }>;
  retrieveSubscription(id: string): Promise<SubscriptionSnapshot>;
  createPortalSession(a: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
  constructEvent(rawBody: string, signature: string): Stripe.Event;
}

export interface BillingRepo {
  getSubscription(userId: string): Promise<SubscriptionRow | null>;
  getCustomerId(userId: string): Promise<string | null>;
  setCustomerId(userId: string, customerId: string): Promise<void>;
  findUserByCustomer(customerId: string): Promise<string | null>;
  writeSubscription(userId: string, snap: SubscriptionSnapshot): Promise<void>;
  /** Atomically appends the id to the user's duplicate list if absent. */
  addDuplicate(userId: string, subscriptionId: string): Promise<void>;
  /** Atomically removes the id from the user's duplicate list (no-op if absent). */
  removeDuplicate(userId: string, subscriptionId: string): Promise<void>;
  setPayerEmail(userId: string, email: string): Promise<void>;
  /** Atomically records the event; true only if this call inserted it (false = already claimed/processed). */
  claimEvent(id: string, type: string): Promise<boolean>;
  /** Deletes a claim so Stripe's retry of a failed event is processed again. */
  releaseEvent(id: string): Promise<void>;
  createParentLink(a: {
    userId: string;
    kind: ParentLinkKind;
    tokenHash: string;
    parentEmail: string;
    expiresAt: Date;
  }): Promise<string>;
  findParentLinkByHash(hash: string): Promise<ParentLink | null>;
  getParentLink(id: string): Promise<ParentLink | null>;
  /** Atomically sets used_at if still unset; false if it was already used (or does not exist). */
  markParentLinkUsed(id: string, at: Date): Promise<boolean>;
  /**
   * Atomically inserts a pay link only if the student has fewer than `limit` pay links created at or after
   * `since`. Returns the new id, or null when the limit is reached.
   */
  createPayLinkIfAllowed(a: {
    userId: string;
    tokenHash: string;
    parentEmail: string;
    expiresAt: Date;
    since: Date;
    limit: number;
  }): Promise<string | null>;
}

export type CheckoutDeps = { repo: BillingRepo; gateway: BillingGateway; priceId: string; appUrl: string };
