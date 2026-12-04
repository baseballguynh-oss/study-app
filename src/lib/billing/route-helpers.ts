import { unstable_rethrow } from "next/navigation";
import { logRouteError } from "@/lib/log-error";
import { accessDeniedResponse, getUserAccess, type UserAccess } from "@/lib/supabase/server";

export type BillingAccessDeps = { getUserAccess: () => Promise<UserAccess> };

const unavailable = () => Response.json({ code: "BILLING_UNAVAILABLE" }, { status: 503 });

/**
 * Shared guard for billing routes: only onboarded signed-in users reach `handler`.
 * Any thrown error (auth outage, Stripe, database) becomes 503 BILLING_UNAVAILABLE and is logged with the
 * route name and safe error fields only (never the message, as it may carry customer data).
 */
export async function withBillingAccess(
  route: string,
  handler: (userId: string) => Promise<Response>,
  deps: BillingAccessDeps = { getUserAccess },
): Promise<Response> {
  try {
    const access = await deps.getUserAccess();
    if (access.kind !== "ok") return accessDeniedResponse(access);
    return await handler(access.userId);
  } catch (err) {
    unstable_rethrow(err); // Next.js control flow (redirect, prerender bail-out) is not a failure.
    logRouteError({ route }, err);
    return unavailable();
  }
}
