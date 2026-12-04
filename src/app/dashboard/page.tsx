import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { createSupabaseServerClient, getUserAccess } from "@/lib/supabase/server";
import { signOut } from "./actions";

export default function DashboardPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <Suspense fallback={<p>Loading...</p>}>
        <Welcome />
      </Suspense>
      <Button asChild variant="link">
        <Link href="/settings/billing">Billing</Link>
      </Button>
      <form action={signOut}>
        <Button type="submit" variant="outline">
          Sign out
        </Button>
      </form>
    </main>
  );
}

async function Welcome() {
  // Server-side gate in addition to the proxy.
  const access = await getUserAccess();
  if (access.kind === "signed_out") redirect("/login");
  if (access.kind === "not_onboarded") redirect("/onboarding");

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("profiles").select("display_name").eq("id", access.userId).maybeSingle();
  return <h1 className="text-2xl font-semibold">Welcome, {data?.display_name ?? "friend"}</h1>;
}
