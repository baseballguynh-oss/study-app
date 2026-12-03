import { accessDeniedResponse, getUserAccess, type UserAccess } from "@/lib/supabase/server";

export type BillingAccessDeps = { getUserAccess: () => Promise<UserAccess> };

const unavailable = () => Response.json({ code: "BILLING_UNAVAILABLE" }, { status: 503 });

/**
 * Shared guard for billing routes: only onboarded signed-in users reach `handler`.
 * Any thrown error (auth outage, Stripe, database) becomes 503 BILLING_UNAVAILABLE. Errors are not logged
 * with their messages here, as they may carry customer data.
 */
export async function withBillingAccess(
  handler: (userId: string) => Promise<Response>,
  deps: BillingAccessDeps = { getUserAccess },
): Promise<Response> {
  try {
    const access = await deps.getUserAccess();
    if (access.kind !== "ok") return accessDeniedResponse(access);
    return await handler(access.userId);
  } catch {
    return unavailable();
  }
}
