import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { redeemParentPayLink } from "@/lib/billing/parent-links";
import { getBillingGateway } from "@/lib/billing/stripe-client";
import { supabaseBillingRepo } from "@/lib/billing/supabase-repo";
import { env } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

// The token is a capability: keep it out of search indexes and Referer headers.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

const COPY = {
  expired: "This link has expired. Ask your student to send a new one.",
  used: "This plan is already paid for — thank you!",
  already_premium: "Your student already has Premium. No payment needed.",
  invalid: "This link isn't valid.",
} as const;

async function Redeem({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const r = await redeemParentPayLink(
    {
      repo: supabaseBillingRepo(createSupabaseAdminClient()),
      gateway: getBillingGateway(),
      priceId: env.STRIPE_PRICE_ID,
      appUrl: env.APP_URL,
      now: () => new Date(),
    },
    token,
  );
  if (r.kind === "redirect") redirect(r.url);
  return <p className="max-w-md text-center text-lg">{COPY[r.kind]}</p>;
}

export default function PayPage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <Suspense fallback={<p>Loading…</p>}>
        <Redeem params={params} />
      </Suspense>
    </main>
  );
}
