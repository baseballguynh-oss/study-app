import { billingStatusFrom } from "@/lib/billing/portal";
import { withBillingAccess } from "@/lib/billing/route-helpers";
import { supabaseBillingRepo } from "@/lib/billing/supabase-repo";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export function GET(): Promise<Response> {
  return withBillingAccess("billing/status", async (userId) => {
    const row = await supabaseBillingRepo(createSupabaseAdminClient()).getSubscription(userId);
    return Response.json(billingStatusFrom(row));
  });
}
