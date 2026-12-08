-- Plan 4 review fixes: a faster help_session_messages.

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
