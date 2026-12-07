-- Homework help repository functions (service role only): open an assignment thread, save a chat exchange.

-- The student's thread for an assignment, created when missing. Sets the mode; the title is a snapshot of the
-- assignment title taken at creation and is never overwritten. Returns no row when the assignment is not p_user's.
create function public.open_help_thread(
  p_user uuid,
  p_assignment uuid,
  p_mode text
) returns setof public.chat_threads
language plpgsql
security definer
set search_path = public
as $$
declare
  v_title text;
begin
  if p_mode not in ('guide', 'answer') then
    raise exception 'INVALID_MODE' using errcode = '22023';
  end if;

  select a.title into v_title from public.assignments a
    where a.id = p_assignment and a.user_id = p_user;
  if not found then
    return;
  end if;

  return query
    insert into public.chat_threads as t (user_id, assignment_id, mode, title)
    values (p_user, p_assignment, p_mode, v_title)
    on conflict (user_id, assignment_id) where assignment_id is not null
    do update set mode = excluded.mode
    returning t.*;
end;
$$;

-- Saves the user message and the assistant reply in order (clock_timestamp), claims the thread's unclaimed
-- attachments for the user message, and bumps the thread's updated_at.
create function public.save_help_exchange(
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
begin
  perform 1 from public.chat_threads t where t.id = p_thread and t.user_id = p_user for update;
  if not found then
    raise exception 'THREAD_NOT_FOUND' using errcode = 'P0002';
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

revoke execute on function public.open_help_thread(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.open_help_thread(uuid, uuid, text) to service_role;
revoke execute on function public.save_help_exchange(uuid, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.save_help_exchange(uuid, uuid, text, text, boolean) to service_role;
