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
  addDuplicate(userId: string, subscriptionId: string): Promise<void>;
  setPayerEmail(userId: string, email: string): Promise<void>;
  hasProcessedEvent(id: string): Promise<boolean>;
  markEventProcessed(id: string, type: string): Promise<void>;
}

export type CheckoutDeps = { repo: BillingRepo; gateway: BillingGateway; priceId: string; appUrl: string };
