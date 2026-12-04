import { createServerClient } from "@supabase/ssr";
import { accessFrom, classifyAuthError, type UserAccess } from "@/lib/auth/access";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { publicEnv } from "@/lib/env";

/** Cookie-bound client acting as the signed-in user (RLS applies). */
export async function createSupabaseServerClient(): Promise<SupabaseClient> {
  const cookieStore = await cookies();
  return createServerClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL, publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Called from a Server Component: cookies are read-only there. The proxy refreshes the session.
        }
      },
    },
  });
}

/** Verified user id (revalidated with the auth server), or null. Never uses getSession(). */
export async function getCurrentUserId(): Promise<string | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  return error ? null : (data.user?.id ?? null);
}

/**
 * Verified user plus onboarding state. Server routes that need the 13+ gate must use this.
 * Throws on auth or database outages so they are never mistaken for signed-out or not-onboarded.
 */
export async function getUserAccess(): Promise<UserAccess> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  const kind = classifyAuthError(error);
  if (kind === "throw") throw new Error(`auth.getUser failed: ${error?.message ?? "unknown error"}`);
  if (kind === "signed_out" || !data.user) return { kind: "signed_out" };
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("onboarded_at")
    .eq("id", data.user.id)
    .maybeSingle();
  if (profileError) throw new Error(`profile lookup failed: ${profileError.message}`);
  return accessFrom(data.user, profile);
}

export { accessDeniedResponse, type UserAccess } from "@/lib/auth/access";
