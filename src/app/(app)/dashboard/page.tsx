import { Suspense } from "react";
import { requireStudent } from "@/lib/auth/page-access";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default function DashboardPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <Suspense fallback={<p>Loading...</p>}>
        <Welcome />
      </Suspense>
    </main>
  );
}

async function Welcome() {
  // Server-side gate in addition to the proxy.
  const userId = await requireStudent();

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("profiles").select("display_name").eq("id", userId).maybeSingle();
  return <h1 className="text-2xl font-semibold">Welcome, {data?.display_name ?? "friend"}</h1>;
}
