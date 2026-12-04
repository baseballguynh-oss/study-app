import { isPremiumStatus } from "./entitlement";
import type { BillingGateway, BillingRepo, SubscriptionRow } from "./types";

export type PortalDeps = { repo: BillingRepo; gateway: BillingGateway; appUrl: string };

export type BillingStatus = {
  premium: boolean;
  status: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  paidByParent: boolean;
};

export async function openPortal(deps: PortalDeps, userId: string): Promise<{ url: string } | { kind: "no_customer" }> {
  const customerId = await deps.repo.getCustomerId(userId);
  if (!customerId) return { kind: "no_customer" };
  const { url } = await deps.gateway.createPortalSession({
    customerId,
    returnUrl: `${deps.appUrl}/settings/billing`,
  });
  return { url };
}

/** Pure mapping from the stored row to the public status shape (no ids or emails leak). */
export function billingStatusFrom(row: SubscriptionRow | null): BillingStatus {
  return {
    premium: isPremiumStatus(row?.status),
    status: row?.status ?? null,
    currentPeriodEnd: row?.currentPeriodEnd?.toISOString() ?? null,
    cancelAtPeriodEnd: row?.cancelAtPeriodEnd ?? false,
    paidByParent: row?.payerEmail != null,
  };
}
