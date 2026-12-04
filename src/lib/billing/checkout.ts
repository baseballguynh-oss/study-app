import { isPremiumStatus } from "./entitlement";
import type { CheckoutDeps } from "./types";

export type CheckoutResult = { kind: "redirect"; url: string } | { kind: "already_premium" };

export async function startCheckout(
  deps: CheckoutDeps,
  a: { userId: string; email: string; payer?: { email: string; parentLinkId: string } },
): Promise<CheckoutResult> {
  const { repo, gateway, priceId, appUrl } = deps;
  const existing = await repo.getSubscription(a.userId);
  if (isPremiumStatus(existing?.status)) return { kind: "already_premium" };

  let customerId = existing?.stripeCustomerId ?? null;
  if (!customerId) {
    customerId = await gateway.createCustomer({ email: a.payer?.email ?? a.email, userId: a.userId });
    await repo.setCustomerId(a.userId, customerId);
  } else if (a.payer) {
    await gateway.updateCustomerEmail(customerId, a.payer.email);
  }

  const session = await gateway.createCheckoutSession({
    customerId,
    userId: a.userId,
    priceId,
    // Parents have no account: the student pages would bounce them to /login, so they get public /pay pages.
    successUrl: a.payer ? `${appUrl}/pay/thanks` : `${appUrl}/billing/success?session_id={CHECKOUT_SESSION_ID}`,
    cancelUrl: a.payer ? `${appUrl}/pay/canceled` : `${appUrl}/dashboard?checkout=canceled`,
    metadata: a.payer ? { parent_link_id: a.payer.parentLinkId } : undefined,
  });
  return { kind: "redirect", url: session.url };
}

/** HTTP mapping for POST /api/billing/checkout. `email` comes from the verified Supabase user, never the request. */
export async function checkoutResponse(
  deps: CheckoutDeps,
  userId: string,
  email: string | null | undefined,
): Promise<Response> {
  if (!email) return Response.json({ code: "EMAIL_REQUIRED" }, { status: 400 });
  const r = await startCheckout(deps, { userId, email });
  return r.kind === "already_premium"
    ? Response.json({ code: "ALREADY_PREMIUM" }, { status: 409 })
    : Response.json({ url: r.url });
}
