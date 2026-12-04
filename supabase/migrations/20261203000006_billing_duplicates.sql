-- Atomic edits of subscriptions.duplicate_subscription_ids. A read-modify-write from the app could lose
-- a concurrent webhook's change; a single UPDATE cannot.

create function public.add_duplicate_subscription(p_user uuid, p_sub text) returns void
language sql
security definer
set search_path = public
as $$
  update public.subscriptions
     set duplicate_subscription_ids = array_append(duplicate_subscription_ids, p_sub),
         updated_at = now()
   where user_id = p_user
     and not (p_sub = any (duplicate_subscription_ids))
$$;

create function public.remove_duplicate_subscription(p_user uuid, p_sub text) returns void
language sql
security definer
set search_path = public
as $$
  update public.subscriptions
     set duplicate_subscription_ids = array_remove(duplicate_subscription_ids, p_sub),
         updated_at = now()
   where user_id = p_user
     and p_sub = any (duplicate_subscription_ids)
$$;

-- Security definer: only the service role (the webhook) may call these.
revoke execute on function public.add_duplicate_subscription(uuid, text) from public, anon, authenticated;
revoke execute on function public.remove_duplicate_subscription(uuid, text) from public, anon, authenticated;
grant execute on function public.add_duplicate_subscription(uuid, text) to service_role;
grant execute on function public.remove_duplicate_subscription(uuid, text) to service_role;
