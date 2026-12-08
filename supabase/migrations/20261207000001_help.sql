-- Homework help: chat threads, messages, attachments; thread-owned help uses, refunds, session counts.

create table public.chat_threads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  assignment_id uuid references public.assignments (id) on delete set null,
  mode text not null check (mode in ('guide', 'answer', 'tutor')),
  title text not null check (char_length(title) between 1 and 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index chat_threads_user_assignment_key
  on public.chat_threads (user_id, assignment_id) where assignment_id is not null;
create index chat_threads_user_updated_idx on public.chat_threads (user_id, updated_at desc);

create trigger chat_threads_set_updated_at
  before update on public.chat_threads
  for each row execute function public.set_updated_at();

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.chat_threads (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) <= 32000),
  incomplete boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);

create index chat_messages_thread_created_idx on public.chat_messages (thread_id, created_at);

create table public.chat_attachments (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.chat_threads (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  message_id uuid references public.chat_messages (id) on delete set null,
  media_type text not null check (media_type in
    ('application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  storage_path text not null unique,
  size_bytes int not null check (size_bytes between 1 and 4194304),
  created_at timestamptz not null default now()
);

create index chat_attachments_thread_idx on public.chat_attachments (thread_id);

alter table public.chat_threads enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_attachments enable row level security;

revoke all on public.chat_threads from anon, authenticated;
grant select on public.chat_threads to authenticated;
grant all on public.chat_threads to service_role;
create policy chat_threads_select_own on public.chat_threads
  for select to authenticated using (user_id = auth.uid());

revoke all on public.chat_messages from anon, authenticated;
grant select on public.chat_messages to authenticated;
grant all on public.chat_messages to service_role;
create policy chat_messages_select_own on public.chat_messages
  for select to authenticated using (user_id = auth.uid());

revoke all on public.chat_attachments from anon, authenticated;
grant all on public.chat_attachments to service_role;

alter table public.classroom_items add column materials jsonb not null default '[]';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('help-uploads', 'help-uploads', false, 4194304,
  array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do nothing;

-- Grants now belong to a thread. Orphans (from before threads existed) cannot be re-used anyway.
delete from public.help_use_grants g
  where not exists (select 1 from public.chat_threads t where t.id = g.thread_id);
alter table public.help_use_grants
  add constraint help_use_grants_thread_fk
  foreign key (thread_id) references public.chat_threads (id) on delete cascade;

-- The student's IANA zone: profile timezone if it names a real zone (case-insensitive, resolved to
-- the canonical name), otherwise UTC. See the notes on consume_help_use in 20261203000003_usage.sql.
create function public.student_tz(p_user uuid) returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select n.name from pg_timezone_names n
      where lower(n.name) = lower((select p.timezone from public.profiles p where p.id = p_user))
      order by n.name = (select p.timezone from public.profiles p where p.id = p_user) desc
      limit 1),
    'UTC'
  )
$$;

create function public.student_local_date(p_user uuid, p_now timestamptz) returns date
language sql
stable
security definer
set search_path = public
as $$
  select (p_now at time zone public.student_tz(p_user))::date
$$;

-- Same behaviour as before, except the thread must exist and belong to p_user (THREAD_NOT_FOUND).
-- Free daily limit is 3; mirrored by FREE_DAILY_HELP_USES in the app (checked by a drift test).
create or replace function public.consume_help_use(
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
  if not exists (select 1 from public.chat_threads t where t.id = p_thread and t.user_id = p_user) then
    raise exception 'THREAD_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_tz := public.student_tz(p_user);
  v_date := public.student_local_date(p_user, p_now);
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

-- Gives back today's use for a thread (e.g. the model call failed before answering).
create function public.refund_help_use(
  p_user uuid,
  p_thread uuid,
  p_now timestamptz default now()
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_date date := public.student_local_date(p_user, p_now);
  v_locked int;
  v_deleted int;
begin
  select d.uses_consumed into v_locked from public.daily_usage d
    where d.user_id = p_user and d.local_date = v_date
    for update;
  if not found then
    return false;
  end if;

  delete from public.help_use_grants g
    where g.user_id = p_user and g.thread_id = p_thread and g.local_date = v_date;
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    return false;
  end if;

  update public.daily_usage d set uses_consumed = greatest(d.uses_consumed - 1, 0)
    where d.user_id = p_user and d.local_date = v_date;
  return true;
end;
$$;

-- User messages in the thread created on the student's local date of p_now.
create function public.help_session_messages(
  p_user uuid,
  p_thread uuid,
  p_now timestamptz default now()
) returns int
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::int from public.chat_messages m
  where m.thread_id = p_thread
    and m.user_id = p_user
    and m.role = 'user'
    and (m.created_at at time zone public.student_tz(p_user))::date = public.student_local_date(p_user, p_now)
$$;

create or replace function public.record_ai_message(
  p_user uuid,
  p_input_tokens int,
  p_output_tokens int,
  p_now timestamptz default now()
) returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_messages int;
begin
  if p_input_tokens < 0 or p_output_tokens < 0 then
    raise exception 'negative token count' using errcode = 'check_violation';
  end if;
  insert into public.ai_usage as a (user_id, usage_date, messages, input_tokens, output_tokens)
  values (p_user, (p_now at time zone 'UTC')::date, 1, p_input_tokens, p_output_tokens)
  on conflict (user_id, usage_date) do update
    set messages = a.messages + 1,
        input_tokens = a.input_tokens + excluded.input_tokens,
        output_tokens = a.output_tokens + excluded.output_tokens
  returning a.messages into v_messages;
  return v_messages;
end;
$$;

revoke execute on function public.consume_help_use(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.consume_help_use(uuid, uuid, timestamptz) to service_role;
revoke execute on function public.record_ai_message(uuid, int, int, timestamptz) from public, anon, authenticated;
grant execute on function public.record_ai_message(uuid, int, int, timestamptz) to service_role;
revoke execute on function public.student_tz(uuid) from public, anon, authenticated;
grant execute on function public.student_tz(uuid) to service_role;
revoke execute on function public.student_local_date(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.student_local_date(uuid, timestamptz) to service_role;
revoke execute on function public.refund_help_use(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.refund_help_use(uuid, uuid, timestamptz) to service_role;
revoke execute on function public.help_session_messages(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.help_session_messages(uuid, uuid, timestamptz) to service_role;
