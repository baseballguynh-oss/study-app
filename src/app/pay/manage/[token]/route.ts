import { openParentManage } from "@/lib/billing/parent-links";
import { getBillingGateway } from "@/lib/billing/stripe-client";
import { supabaseBillingRepo } from "@/lib/billing/supabase-repo";
import { env } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/** 303 to the Stripe portal, or to /pay/invalid (which renders the "isn't valid" copy). Any failure is invalid too. */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }): Promise<Response> {
  const invalid = () => Response.redirect(new URL("/pay/invalid", env.APP_URL), 303);
  try {
    const { token } = await ctx.params;
    const r = await openParentManage(
      {
        repo: supabaseBillingRepo(createSupabaseAdminClient()),
        gateway: getBillingGateway(),
        appUrl: env.APP_URL,
        now: () => new Date(),
      },
      token,
    );
    return "url" in r ? Response.redirect(r.url, 303) : invalid();
  } catch {
    return invalid();
  }
}
