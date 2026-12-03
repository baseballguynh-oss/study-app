import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { createSupabaseServerClient, getCurrentUserId } from "@/lib/supabase/server";
import { signOut } from "./actions";

export default function DashboardPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <Suspense fallback={<p>Loading...</p>}>
        <Welcome />
      </Suspense>
      <form action={signOut}>
        <Button type="submit" variant="outline">
          Sign out
        </Button>
      </form>
    </main>
  );
}

async function Welcome() {
  const userId = await getCurrentUserId();
  let name: string | null = null;
  if (userId) {
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase.from("profiles").select("display_name").eq("id", userId).maybeSingle();
    name = data?.display_name ?? null;
  }
  return <h1 className="text-2xl font-semibold">Welcome, {name ?? "friend"}</h1>;
}
