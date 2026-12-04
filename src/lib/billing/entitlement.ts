// Twin of public.is_premium in supabase/migrations/20261203000002_billing.sql; keep in sync.
export const PREMIUM_STATUSES = ["active", "trialing", "past_due"] as const;

export function isPremiumStatus(status: string | null | undefined): boolean {
  return (PREMIUM_STATUSES as readonly string[]).includes(status ?? "");
}
