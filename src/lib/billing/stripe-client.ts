import "server-only";
import Stripe from "stripe";
import { env } from "@/lib/env";
import { stripeGateway } from "./stripe-gateway";
import type { BillingGateway } from "./types";

let client: Stripe | undefined;

/** The one place the Stripe SDK client is constructed. Lazy so a missing env var never breaks import or build. */
export function getStripe(): Stripe {
  return (client ??= new Stripe(env.STRIPE_SECRET_KEY));
}

export function getBillingGateway(): BillingGateway {
  return stripeGateway(getStripe(), env.STRIPE_WEBHOOK_SECRET);
}
