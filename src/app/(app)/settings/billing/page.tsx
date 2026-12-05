import { Suspense } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireStudent } from "@/lib/auth/page-access";
import { billingStatusFrom } from "@/lib/billing/portal";
import { supabaseBillingRepo } from "@/lib/billing/supabase-repo";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { ManageBillingButton } from "./manage-billing-button";

export default function BillingSettingsPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <Suspense fallback={<p>Loading...</p>}>
        <BillingDetails />
      </Suspense>
    </main>
  );
}

async function BillingDetails() {
  // Server-side gate in addition to the proxy.
  const userId = await requireStudent();

  const s = billingStatusFrom(await supabaseBillingRepo(createSupabaseAdminClient()).getSubscription(userId));
  const date = s.currentPeriodEnd
    ? new Date(s.currentPeriodEnd).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" })
    : null;

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>Billing</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p>Plan: {s.premium ? "Premium" : "Free"}</p>
        {s.premium && date ? (
          <p className="text-sm text-muted-foreground">
            {s.cancelAtPeriodEnd ? `Premium ends on ${date}` : `Renews on ${date}`}
          </p>
        ) : null}
        {s.status ? <ManageBillingButton paidByParent={s.paidByParent} /> : null}
      </CardContent>
    </Card>
  );
}
