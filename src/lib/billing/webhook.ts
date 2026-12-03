import type Stripe from "stripe";
import { isPremiumStatus } from "./entitlement";
import type { BillingGateway, BillingRepo, SubscriptionSnapshot } from "./types";

export type WebhookDeps = {
  repo: BillingRepo;
  gateway: BillingGateway;
  onParentCheckoutCompleted?: (a: { parentLinkId: string; userId: string }) => Promise<void>;
  /** Callers must pass only safe fields: never the raw body, signature or secrets. */
  log?: (msg: string, data?: object) => void;
};

type Result = { status: number; body: string };

/** Stripe fields that are an id string, or an expanded object, or null. */
function idOf(v: string | { id: string } | null | undefined): string | null {
  if (!v) return null;
  return typeof v === "string" ? v : v.id;
}

/**
 * Brings the user's stored subscription in line with a freshly fetched Stripe subscription.
 * A non-premium snapshot never overwrites a different premium subscription.
 */
async function syncSubscription(repo: BillingRepo, gateway: BillingGateway, userId: string, snap: SubscriptionSnapshot) {
  const stored = await repo.getSubscription(userId);

  if (stored?.stripeSubscriptionId && snap.id !== stored.stripeSubscriptionId && isPremiumStatus(stored.status)) {
    // The student already has a live subscription; the snapshot is a duplicate or a late event for another one.
    if (isPremiumStatus(snap.status)) await repo.addDuplicate(userId, snap.id);
    else await repo.removeDuplicate(userId, snap.id);
    return;
  }

  await repo.writeSubscription(userId, snap);
  const duplicates = (stored?.duplicateSubscriptionIds ?? []).filter((d) => d !== snap.id);
  if (stored?.duplicateSubscriptionIds.includes(snap.id)) await repo.removeDuplicate(userId, snap.id);

  if (isPremiumStatus(snap.status)) return;
  // The stored subscription is dead: promote a still-live duplicate so the student keeps access.
  for (const dupId of duplicates) {
    const dup = await gateway.retrieveSubscription(dupId);
    if (isPremiumStatus(dup.status)) {
      await repo.writeSubscription(userId, dup);
      await repo.removeDuplicate(userId, dupId);
      return;
    }
  }
}

async function syncById(
  deps: WebhookDeps,
  eventId: string,
  subscriptionId: string,
  knownUserId: string | null,
): Promise<string | null> {
  const { repo, gateway, log } = deps;
  const snap = await gateway.retrieveSubscription(subscriptionId); // never trust the payload's state
  let userId = knownUserId;
  if (userId) {
    await repo.setCustomerId(userId, snap.customerId);
  } else {
    userId = (await repo.findUserByCustomer(snap.customerId)) ?? snap.userIdFromMetadata;
    if (!userId) {
      log?.("unknown_customer", { eventId, subscriptionId });
      return null;
    }
    await repo.setCustomerId(userId, snap.customerId);
  }
  await syncSubscription(repo, gateway, userId, snap);
  return userId;
}

async function dispatch(deps: WebhookDeps, event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      const subscriptionId = idOf(session.subscription);
      if (!subscriptionId) {
        deps.log?.("checkout_without_subscription", { eventId: event.id });
        return;
      }
      const syncedUserId = await syncById(deps, event.id, subscriptionId, session.client_reference_id);
      const parentLinkId = session.metadata?.parent_link_id;
      // client_reference_id is always the student's id (set by startCheckout), so it wins even when the sync resolved nobody.
      const userId = session.client_reference_id ?? syncedUserId;
      if (userId && parentLinkId && deps.onParentCheckoutCompleted) {
        await deps.onParentCheckoutCompleted({ parentLinkId, userId });
      }
      return;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await syncById(deps, event.id, event.data.object.id, null);
      return;
    case "invoice.paid":
    case "invoice.payment_failed": {
      const subscriptionId = idOf(event.data.object.parent?.subscription_details?.subscription);
      if (!subscriptionId) return; // not a subscription invoice
      await syncById(deps, event.id, subscriptionId, null);
      return;
    }
    default:
      return;
  }
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : "unknown error";
}

export async function handleStripeWebhook(deps: WebhookDeps, rawBody: string, signature: string | null): Promise<Result> {
  const { repo, gateway, log } = deps;

  if (!signature) {
    log?.("webhook_missing_signature");
    return { status: 400, body: "missing signature" };
  }
  let event: Stripe.Event;
  try {
    event = gateway.constructEvent(rawBody, signature);
  } catch {
    log?.("webhook_bad_signature"); // never log the signature or body
    return { status: 400, body: "invalid signature" };
  }

  try {
    if (!(await repo.claimEvent(event.id, event.type))) return { status: 200, body: "duplicate" };
  } catch (e) {
    log?.("webhook_claim_failed", { eventId: event.id, type: event.type, error: errorMessage(e) });
    return { status: 500, body: "error" };
  }

  try {
    await dispatch(deps, event);
    return { status: 200, body: "ok" };
  } catch (e) {
    log?.("webhook_failed", { eventId: event.id, type: event.type, error: errorMessage(e) });
    try {
      await repo.releaseEvent(event.id); // so Stripe's retry is processed
    } catch (releaseError) {
      log?.("webhook_release_failed", { eventId: event.id, error: errorMessage(releaseError) });
    }
    return { status: 500, body: "error" };
  }
}
