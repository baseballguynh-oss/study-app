-- "Ask a parent to pay" pay links and post-payment manage links. Only sha256 hashes of the tokens are stored.
create table public.parent_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('pay', 'manage')),
  token_hash text not null unique,
  parent_email text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index parent_links_user_created_idx on public.parent_links (user_id, created_at);

alter table public.parent_links enable row level security;

-- Service role only: students get no access at all (links carry the parent's email and payment capability).
revoke all on public.parent_links from anon, authenticated;
grant all on public.parent_links to service_role;
