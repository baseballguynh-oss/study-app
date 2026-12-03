import { getBillingGateway } from "@/lib/billing/stripe-client";
import { supabaseBillingRepo } from "@/lib/billing/supabase-repo";
import { handleStripeWebhook } from "@/lib/billing/webhook";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function POST(req: Request): Promise<Response> {
  const rawBody = await req.text(); // raw body: the signature covers the exact bytes
  const { status, body } = await handleStripeWebhook(
    {
      repo: supabaseBillingRepo(createSupabaseAdminClient()),
      gateway: getBillingGateway(),
      log: (msg, data) => console.error(`[stripe-webhook] ${msg}`, data ?? ""),
    },
    rawBody,
    req.headers.get("stripe-signature"),
  );
  return new Response(body, { status });
}
