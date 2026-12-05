-- Google Classroom: connections (encrypted refresh token), synced courses and items, links from
-- tests/assignments to their source item, a guard on synced assignment fields, the sync lease and
-- the background-AI (test detection) budget.
create table public.google_connections (
  user_id uuid primary key references auth.users (id) on delete cascade,
  encrypted_refresh_token text not null,
  scopes text[] not null,
  status text not null default 'active' check (status in ('active', 'needs_reconnect')),
  last_synced_at timestamptz,
  sync_started_at timestamptz,
  last_error text check (last_error ~ '^[A-Za-z0-9_.-]{1,64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger google_connections_set_updated_at
  before update on public.google_connections
  for each row execute function public.set_updated_at();

create table public.courses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  classroom_id text not null,
  name text not null check (char_length(name) between 1 and 300),
  active boolean not null default true,
  unique (user_id, classroom_id)
);

create table public.classroom_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid not null references public.courses (id) on delete cascade,
  classroom_id text not null,
  kind text not null check (kind in ('coursework', 'announcement')),
  title text not null check (char_length(title) <= 300),
  body text not null default '' check (char_length(body) <= 8000),
  due_at timestamptz,
  posted_at timestamptz not null,
  link text,
  content_hash text not null,
  parsed_hash text,
  parse_status text not null default 'pending' check (parse_status in ('pending', 'done', 'skipped', 'failed')),
  parse_attempts int not null default 0,
  parse_started_at timestamptz,
  turned_in_at timestamptz,
  unique (user_id, kind, classroom_id)
);

create index classroom_items_parse_idx on public.classroom_items (parse_status, posted_at desc);

create table public.background_ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  usage_date date not null,
  parses int not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cost_micro_usd bigint not null default 0,
  primary key (user_id, usage_date)
);

create index background_ai_usage_date_idx on public.background_ai_usage (usage_date);

-- Plain unique constraints (NULLS DISTINCT: any number of unlinked rows) so the sync can upsert with
-- on conflict (source_item_id); a partial index would not match an ON CONFLICT without its predicate.
alter table public.tests
  add column course_id uuid references public.courses (id) on delete set null,
  add column source_item_id uuid references public.classroom_items (id) on delete set null,
  add constraint tests_source_item_key unique (source_item_id);
create index tests_course_idx on public.tests (course_id);

alter table public.assignments
  add column course_id uuid references public.courses (id) on delete set null,
  add column source_item_id uuid references public.classroom_items (id) on delete set null,
  add column hidden_at timestamptz,
  add constraint assignments_source_item_key unique (source_item_id);
create index assignments_course_idx on public.assignments (course_id);

alter table public.google_connections enable row level security;
alter table public.courses enable row level security;
alter table public.classroom_items enable row level security;
alter table public.background_ai_usage enable row level security;

-- Supabase grants API roles everything by default; narrow it explicitly. anon gets nothing.
-- Only the service role (sync jobs, OAuth callback) writes these tables.
revoke all on public.google_connections, public.courses, public.classroom_items, public.background_ai_usage
  from anon, authenticated;
grant all on public.google_connections, public.courses, public.classroom_items, public.background_ai_usage
  to service_role;

-- Never the encrypted refresh token, scopes or the lease.
grant select (user_id, status, last_synced_at, last_error, created_at) on public.google_connections to authenticated;
grant select (id, user_id, name, active) on public.courses to authenticated;
-- body, hashes and parse state stay server-side.
grant select (id, user_id, course_id, kind, title, due_at, posted_at, link) on public.classroom_items to authenticated;

create policy google_connections_select_own on public.google_connections
  for select to authenticated using (user_id = auth.uid());
create policy courses_select_own on public.courses
  for select to authenticated using (user_id = auth.uid());
create policy classroom_items_select_own on public.classroom_items
  for select to authenticated using (user_id = auth.uid());

-- The new tests/assignments columns are written only by the service role, except that a student may
-- hide an assignment. (Table-level select already covers the new columns.)
grant update (hidden_at) on public.assignments to authenticated;

-- Synced and detected rows are hidden/dismissed, not deleted (a delete would come back on the next sync).
drop policy tests_delete_own on public.tests;
create policy tests_delete_own on public.tests
  for delete to authenticated using (user_id = auth.uid() and source = 'manual');
drop policy assignments_delete_own on public.assignments;
create policy assignments_delete_own on public.assignments
  for delete to authenticated using (user_id = auth.uid() and source = 'manual');

-- Classroom owns a synced assignment's title, due date and course; a student may only complete or hide it.
-- Runs as the invoker, so current_user is the API role.
create function public.guard_synced_assignment() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user = 'authenticated' and old.source = 'classroom' and (
    new.title is distinct from old.title
    or new.due_at is distinct from old.due_at
    or new.course_label is distinct from old.course_label
    or new.course_id is distinct from old.course_id
    or new.source_item_id is distinct from old.source_item_id
  ) then
    raise exception 'synced assignment fields are read-only' using errcode = '42501';
  end if;
  return new;
end
$$;

create trigger assignments_guard_synced
  before update on public.assignments
  for each row execute function public.guard_synced_assignment();

-- Claims up to p_limit due connections for a sync run (lease = sync_started_at, 10 minutes). Ordered by the
-- last attempt (a failed attempt keeps sync_started_at as back-off), never-attempted first.
-- Due = never synced or last synced over 3h50m ago. SKIP LOCKED keeps concurrent runners disjoint;
-- a row committed by another runner meanwhile is re-checked against the lease and dropped.
create function public.claim_sync_batch(p_limit int, p_now timestamptz) returns setof uuid
language sql
security definer
set search_path = public
as $$
  with picked as (
    select g.user_id from public.google_connections g
    where g.status = 'active'
      and (g.last_synced_at is null or g.last_synced_at < p_now - interval '3 hours 50 minutes')
      and (g.sync_started_at is null or g.sync_started_at < p_now - interval '10 minutes')
    order by coalesce(g.sync_started_at, g.last_synced_at) nulls first
    limit p_limit
    for update skip locked
  )
  update public.google_connections g set sync_started_at = p_now
  from picked
  where g.user_id = picked.user_id
  returning g.user_id
$$;

-- Claims up to p_limit pending items for parsing (lease = parse_started_at, 10 minutes), newest first,
-- optionally for one user. SKIP LOCKED keeps concurrent runners disjoint.
create function public.claim_pending_items(p_limit int, p_user uuid, p_now timestamptz) returns setof uuid
language sql
security definer
set search_path = public
as $$
  with picked as (
    select i.id from public.classroom_items i
    where i.parse_status = 'pending'
      and (i.parse_started_at is null or i.parse_started_at < p_now - interval '10 minutes')
      and (p_user is null or i.user_id = p_user)
    order by i.posted_at desc
    limit p_limit
    for update skip locked
  )
  update public.classroom_items i set parse_started_at = p_now
  from picked
  where i.id = picked.id
  returning i.id
$$;

-- Claims the same lease for one user (on connect / "sync now"); true if this call took it.
create function public.claim_user_sync(p_user uuid, p_min_age interval, p_now timestamptz) returns boolean
language sql
security definer
set search_path = public
as $$
  with claimed as (
    update public.google_connections g set sync_started_at = p_now
    where g.user_id = p_user
      and g.status = 'active'
      and (g.last_synced_at is null or g.last_synced_at < p_now - p_min_age)
      and (g.sync_started_at is null or g.sync_started_at < p_now - interval '10 minutes')
    returning 1
  )
  select exists (select 1 from claimed)
$$;

-- Reserves one background parse for today (UTC) and books its estimated cost up front, so concurrent
-- parses cannot overshoot the global budget. The advisory lock serialises all reservations.
-- record_background_ai later replaces the estimate with the real cost.
create function public.reserve_background_parse(
  p_user uuid,
  p_cap int,
  p_budget_micro_usd bigint,
  p_estimate_micro_usd bigint,
  p_now timestamptz
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_date date := (p_now at time zone 'UTC')::date;
  v_parses int;
begin
  if p_estimate_micro_usd < 0 then
    raise exception 'negative estimate';
  end if;

  perform pg_advisory_xact_lock(hashtext('background_ai'));

  if coalesce((select sum(u.cost_micro_usd) from public.background_ai_usage u where u.usage_date = v_date), 0)
      + p_estimate_micro_usd > p_budget_micro_usd then
    return 'global_cap';
  end if;

  select u.parses into v_parses from public.background_ai_usage u
    where u.user_id = p_user and u.usage_date = v_date;
  if coalesce(v_parses, 0) >= p_cap then
    return 'user_cap';
  end if;

  insert into public.background_ai_usage as u (user_id, usage_date, parses, cost_micro_usd)
  values (p_user, v_date, 1, p_estimate_micro_usd)
  on conflict (user_id, usage_date) do update
    set parses = u.parses + 1,
        cost_micro_usd = u.cost_micro_usd + excluded.cost_micro_usd;
  return 'ok';
end;
$$;

-- Records a background parse's tokens and reconciles its cost (adds actual minus reserved; pass 0 reserved
-- if nothing was reserved). Tokens also count toward the student's ai_usage (messages untouched:
-- background parses are not chat messages).
create function public.record_background_ai(
  p_user uuid,
  p_input int,
  p_output int,
  p_cost_micro_usd bigint,
  p_reserved_micro_usd bigint,
  p_now timestamptz
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_date date := (p_now at time zone 'UTC')::date;
begin
  if p_input < 0 or p_output < 0 or p_cost_micro_usd < 0 or p_reserved_micro_usd < 0 then
    raise exception 'negative usage';
  end if;

  insert into public.background_ai_usage as u (user_id, usage_date, input_tokens, output_tokens, cost_micro_usd)
  values (p_user, v_date, p_input, p_output, p_cost_micro_usd - p_reserved_micro_usd)
  on conflict (user_id, usage_date) do update
    set input_tokens = u.input_tokens + excluded.input_tokens,
        output_tokens = u.output_tokens + excluded.output_tokens,
        cost_micro_usd = u.cost_micro_usd + excluded.cost_micro_usd;

  insert into public.ai_usage as a (user_id, usage_date, messages, input_tokens, output_tokens)
  values (p_user, v_date, 0, p_input, p_output)
  on conflict (user_id, usage_date) do update
    set input_tokens = a.input_tokens + excluded.input_tokens,
        output_tokens = a.output_tokens + excluded.output_tokens;
end;
$$;

revoke execute on function public.claim_sync_batch(int, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_sync_batch(int, timestamptz) to service_role;
revoke execute on function public.claim_pending_items(int, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_pending_items(int, uuid, timestamptz) to service_role;
revoke execute on function public.claim_user_sync(uuid, interval, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_user_sync(uuid, interval, timestamptz) to service_role;
revoke execute on function public.reserve_background_parse(uuid, int, bigint, bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.reserve_background_parse(uuid, int, bigint, bigint, timestamptz) to service_role;
revoke execute on function public.record_background_ai(uuid, int, int, bigint, bigint, timestamptz) from public, anon, authenticated;
grant execute on function public.record_background_ai(uuid, int, int, bigint, bigint, timestamptz) to service_role;
