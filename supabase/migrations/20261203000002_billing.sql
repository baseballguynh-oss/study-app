create table public.subscriptions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  status text,
  price_id text,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  payer_email text,
  duplicate_subscription_ids text[] not null default '{}',
  updated_at timestamptz not null default now()
);

create table public.stripe_events (
  event_id text primary key,
  type text not null,
  processed_at timestamptz not null default now()
);

alter table public.subscriptions enable row level security;
alter table public.stripe_events enable row level security;

-- Supabase grants API roles everything by default; narrow it explicitly.
-- Only the service role (Stripe webhook) writes; students may read their own subscription.
revoke all on public.subscriptions from anon, authenticated;
grant select on public.subscriptions to authenticated;
grant all on public.subscriptions to service_role;

create policy subscriptions_select_own on public.subscriptions
  for select to authenticated using (user_id = auth.uid());

revoke all on public.stripe_events from anon, authenticated;
grant all on public.stripe_events to service_role;

-- Twin of isPremiumStatus in src/lib/billing/entitlement.ts; keep in sync.
create function public.is_premium(p_user uuid) returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select status in ('active', 'trialing', 'past_due') from public.subscriptions where user_id = p_user),
    false
  )
$$;

-- Security definer: without this any signed-in student could probe other users' premium state.
revoke execute on function public.is_premium(uuid) from public, anon, authenticated;
grant execute on function public.is_premium(uuid) to service_role;
