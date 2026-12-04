import { getBillingGateway } from "@/lib/billing/stripe-client";
import { supabaseBillingRepo } from "@/lib/billing/supabase-repo";
import { onParentCheckoutCompleted } from "@/lib/billing/parent-links";
import { handleStripeWebhook } from "@/lib/billing/webhook";
import { getEmailSender } from "@/lib/email/default-sender";
import { env } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(req: Request): Promise<Response> {
  const rawBody = await req.text(); // raw body: the signature covers the exact bytes
  const repo = supabaseBillingRepo(createSupabaseAdminClient());
  const log = (msg: string, data?: object) => console.error(`[stripe-webhook] ${msg}`, data ?? "");
  const { status, body } = await handleStripeWebhook(
    {
      repo,
      gateway: getBillingGateway(),
      onParentCheckoutCompleted: onParentCheckoutCompleted({
        repo,
        email: getEmailSender(),
        appUrl: env.APP_URL,
        now: () => new Date(),
        log,
      }),
      log,
    },
    rawBody,
    req.headers.get("stripe-signature"),
  );
  return new Response(body, { status });
}
