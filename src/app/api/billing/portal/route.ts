import { openPortal } from "@/lib/billing/portal";
import { withBillingAccess } from "@/lib/billing/route-helpers";
import { getBillingGateway } from "@/lib/billing/stripe-client";
import { supabaseBillingRepo } from "@/lib/billing/supabase-repo";
import { env } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export function POST(): Promise<Response> {
  return withBillingAccess("billing/portal", async (userId) => {
    const r = await openPortal(
      { repo: supabaseBillingRepo(createSupabaseAdminClient()), gateway: getBillingGateway(), appUrl: env.APP_URL },
      userId,
    );
    return "url" in r ? Response.json({ url: r.url }) : Response.json({ code: "NO_CUSTOMER" }, { status: 404 });
  });
}
