-- Atomic "check the per-student limit, then insert a pay link". The advisory lock serialises concurrent
-- requests for the same student so they cannot all observe a count below the limit.
create function public.create_pay_link_if_allowed(
  p_user uuid,
  p_token_hash text,
  p_parent_email text,
  p_expires_at timestamptz,
  p_since timestamptz,
  p_limit int
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext(p_user::text));
  if (select count(*) from public.parent_links
        where user_id = p_user and kind = 'pay' and created_at >= p_since) >= p_limit then
    return null;
  end if;
  insert into public.parent_links (user_id, kind, token_hash, parent_email, expires_at)
    values (p_user, 'pay', p_token_hash, p_parent_email, p_expires_at)
    returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.create_pay_link_if_allowed(uuid, text, text, timestamptz, timestamptz, int)
  from public, anon, authenticated;
grant execute on function public.create_pay_link_if_allowed(uuid, text, text, timestamptz, timestamptz, int)
  to service_role;
