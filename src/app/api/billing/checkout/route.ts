import { checkoutResponse } from "@/lib/billing/checkout";
import { withBillingAccess } from "@/lib/billing/route-helpers";
import { getBillingGateway } from "@/lib/billing/stripe-client";
import { supabaseBillingRepo } from "@/lib/billing/supabase-repo";
import { env } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export function POST(): Promise<Response> {
  return withBillingAccess("billing/checkout", async (userId) => {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    if (error) throw new Error("auth.getUser failed");
    return checkoutResponse(
      {
        repo: supabaseBillingRepo(createSupabaseAdminClient()),
        gateway: getBillingGateway(),
        priceId: env.STRIPE_PRICE_ID,
        appUrl: env.APP_URL,
      },
      userId,
      data.user?.email,
    );
  });
}
