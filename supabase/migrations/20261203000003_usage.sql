create table public.daily_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  local_date date not null,
  uses_consumed int not null default 0,
  primary key (user_id, local_date)
);

create table public.help_use_grants (
  user_id uuid not null references auth.users (id) on delete cascade,
  thread_id uuid not null,
  local_date date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, thread_id, local_date)
);

create table public.ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  usage_date date not null,
  messages int not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  primary key (user_id, usage_date)
);

alter table public.daily_usage enable row level security;
alter table public.help_use_grants enable row level security;
alter table public.ai_usage enable row level security;

-- Supabase grants API roles everything by default; narrow it explicitly.
-- Only the service role writes. Students may read their own daily_usage ("2 of 3 left").
revoke all on public.daily_usage from anon, authenticated;
grant select on public.daily_usage to authenticated;
grant all on public.daily_usage to service_role;
create policy daily_usage_select_own on public.daily_usage
  for select to authenticated using (user_id = auth.uid());

revoke all on public.help_use_grants from anon, authenticated;
grant all on public.help_use_grants to service_role;

revoke all on public.ai_usage from anon, authenticated;
grant all on public.ai_usage to service_role;

-- Atomically spend (or re-use) one daily help use for a student.
--
-- Free daily limit is 3; mirrored by FREE_DAILY_HELP_USES in the app (Task 6). Keep in sync.
--
-- "Day" is the student's local calendar day. The profile's timezone is free text (validated in the
-- app, not the DB), so it is only trusted if it names a zone in pg_timezone_names. Matching is
-- case-insensitive and resolves to the canonical name ("america/new_york" -> America/New_York).
-- Anything else (null, "Mars/Olympus", offsets like "+01:00", which Postgres would read with
-- inverted POSIX sign semantics) falls back to UTC.
--
-- Known, accepted behaviour: a student who changes their profile time zone can begin a new local
-- date early and front-load up to about one extra day of uses; the long-run average stays 3 per
-- local day. This is deliberately not prevented.
--
-- Concurrency: the daily_usage row is created (on conflict do nothing) and then locked with
-- FOR UPDATE, which serialises all calls for the same user and day. The grant-exists check runs
-- only after the lock is held.
--
-- Security definer so it can call is_premium (executable only by service_role); executable only
-- by service_role itself.
create function public.consume_help_use(
  p_user uuid,
  p_thread uuid,
  p_now timestamptz default now()
) returns table (allowed boolean, charged boolean, remaining int, resets_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  c_limit constant int := 3;
  v_tz text;
  v_date date;
  v_resets timestamptz;
  v_used int;
begin
  select coalesce(
    (select n.name from pg_timezone_names n
      where lower(n.name) = lower((select p.timezone from public.profiles p where p.id = p_user))
      order by n.name = (select p.timezone from public.profiles p where p.id = p_user) desc
      limit 1),
    'UTC'
  ) into v_tz;

  v_date := (p_now at time zone v_tz)::date;
  -- Local midnight of the next calendar date, so DST-change days (23h/25h) are handled correctly.
  v_resets := (v_date + 1)::timestamp at time zone v_tz;

  if public.is_premium(p_user) then
    return query select true, false, null::int, v_resets;
    return;
  end if;

  insert into public.daily_usage (user_id, local_date) values (p_user, v_date)
    on conflict do nothing;
  select d.uses_consumed into v_used from public.daily_usage d
    where d.user_id = p_user and d.local_date = v_date
    for update;

  if exists (
    select 1 from public.help_use_grants g
    where g.user_id = p_user and g.thread_id = p_thread and g.local_date = v_date
  ) then
    return query select true, false, greatest(c_limit - v_used, 0), v_resets;
    return;
  end if;

  if v_used >= c_limit then
    return query select false, false, 0, v_resets;
    return;
  end if;

  update public.daily_usage d set uses_consumed = d.uses_consumed + 1
    where d.user_id = p_user and d.local_date = v_date;
  insert into public.help_use_grants (user_id, thread_id, local_date) values (p_user, p_thread, v_date);
  return query select true, true, greatest(c_limit - (v_used + 1), 0), v_resets;
end;
$$;

-- Counts one AI message (and its tokens) against today's UTC row; returns messages today.
create function public.record_ai_message(
  p_user uuid,
  p_input_tokens int,
  p_output_tokens int,
  p_now timestamptz default now()
) returns int
language sql
security definer
set search_path = public
as $$
  insert into public.ai_usage as a (user_id, usage_date, messages, input_tokens, output_tokens)
  values (p_user, (p_now at time zone 'UTC')::date, 1, p_input_tokens, p_output_tokens)
  on conflict (user_id, usage_date) do update
    set messages = a.messages + 1,
        input_tokens = a.input_tokens + excluded.input_tokens,
        output_tokens = a.output_tokens + excluded.output_tokens
  returning a.messages
$$;

create function public.ai_messages_today(p_user uuid, p_now timestamptz default now()) returns int
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select messages from public.ai_usage where user_id = p_user and usage_date = (p_now at time zone 'UTC')::date),
    0
  )
$$;

revoke execute on function public.consume_help_use(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.consume_help_use(uuid, uuid, timestamptz) to service_role;
revoke execute on function public.record_ai_message(uuid, int, int, timestamptz) from public, anon, authenticated;
grant execute on function public.record_ai_message(uuid, int, int, timestamptz) to service_role;
revoke execute on function public.ai_messages_today(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_messages_today(uuid, timestamptz) to service_role;
