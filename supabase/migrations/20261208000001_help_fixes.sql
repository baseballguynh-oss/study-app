-- Plan 4 review fixes: a faster help_session_messages; saves and refunds that never under-charge a help use.

-- Same signature, grants and result as before (user messages in the thread created on the student's local date of
-- p_now). The zone and the local date are resolved once, then rows are matched by a created_at range, so the cost no
-- longer grows with a zone lookup per message.
create or replace function public.help_session_messages(
  p_user uuid,
  p_thread uuid,
  p_now timestamptz default now()
) returns int
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tz text := public.student_tz(p_user);
  v_date date := (p_now at time zone v_tz)::date;
  v_count int;
begin
  select count(*)::int into v_count from public.chat_messages m
  where m.thread_id = p_thread
    and m.user_id = p_user
    and m.role = 'user'
    and m.created_at >= (v_date)::timestamp at time zone v_tz
    and m.created_at < (v_date + 1)::timestamp at time zone v_tz;
  return v_count;
end;
$$;

revoke execute on function public.help_session_messages(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.help_session_messages(uuid, uuid, timestamptz) to service_role;

-- A request that re-uses a thread's grant (charged = false) relies on the request that created it. If that one fails
-- and refunds while the other is still running, the grant is gone and the saved help would cost no use. Two guards,
-- both under the same daily_usage row lock that consume_help_use and refund_help_use take:
-- * save_help_exchange makes sure today's grant exists for a free student, charging the use again when it is missing
--   (at worst one over the daily limit in this race; never under-charged). Premium students are not touched.
-- * refund_help_use gives nothing back once a user message was saved on the thread today.
create or replace function public.save_help_exchange(
  p_user uuid,
  p_thread uuid,
  p_user_text text,
  p_assistant_text text,
  p_incomplete boolean
) returns table (user_message_id uuid, assistant_message_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_msg uuid;
  v_assistant_msg uuid;
  v_tz text;
  v_date date;
begin
  perform 1 from public.chat_threads t where t.id = p_thread and t.user_id = p_user for update;
  if not found then
    raise exception 'THREAD_NOT_FOUND' using errcode = 'P0002';
  end if;

  if not public.is_premium(p_user) then
    v_tz := public.student_tz(p_user);
    v_date := (now() at time zone v_tz)::date;
    insert into public.daily_usage (user_id, local_date) values (p_user, v_date)
      on conflict do nothing;
    perform 1 from public.daily_usage d
      where d.user_id = p_user and d.local_date = v_date
      for update;
    if not exists (
      select 1 from public.help_use_grants g
      where g.user_id = p_user and g.thread_id = p_thread and g.local_date = v_date
    ) then
      insert into public.help_use_grants (user_id, thread_id, local_date) values (p_user, p_thread, v_date);
      update public.daily_usage d set uses_consumed = d.uses_consumed + 1
        where d.user_id = p_user and d.local_date = v_date;
    end if;
  end if;

  insert into public.chat_messages (thread_id, user_id, role, content, incomplete)
    values (p_thread, p_user, 'user', p_user_text, false)
    returning id into v_user_msg;
  insert into public.chat_messages (thread_id, user_id, role, content, incomplete)
    values (p_thread, p_user, 'assistant', p_assistant_text, p_incomplete)
    returning id into v_assistant_msg;

  update public.chat_attachments a set message_id = v_user_msg
    where a.thread_id = p_thread and a.user_id = p_user and a.message_id is null;

  update public.chat_threads t set updated_at = clock_timestamp() where t.id = p_thread;

  return query select v_user_msg, v_assistant_msg;
end;
$$;

create or replace function public.refund_help_use(
  p_user uuid,
  p_thread uuid,
  p_now timestamptz default now()
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tz text := public.student_tz(p_user);
  v_date date := (p_now at time zone v_tz)::date;
  v_locked int;
  v_deleted int;
begin
  select d.uses_consumed into v_locked from public.daily_usage d
    where d.user_id = p_user and d.local_date = v_date
    for update;
  if not found then
    return false;
  end if;

  if exists (
    select 1 from public.chat_messages m
    where m.thread_id = p_thread
      and m.user_id = p_user
      and m.role = 'user'
      and m.created_at >= (v_date)::timestamp at time zone v_tz
      and m.created_at < (v_date + 1)::timestamp at time zone v_tz
  ) then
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

revoke execute on function public.save_help_exchange(uuid, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.save_help_exchange(uuid, uuid, text, text, boolean) to service_role;
revoke execute on function public.refund_help_use(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.refund_help_use(uuid, uuid, timestamptz) to service_role;
