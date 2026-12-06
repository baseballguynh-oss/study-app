-- Final review fixes for the Classroom pipeline.
-- 1. Detected-test writes follow the content that was parsed: upsert_detected_test takes the claimed content hash
--    and acts only while the item still has it, and clear_detected_candidate removes an item's stale candidate when
--    a re-parse finds no test. A confirmed or dismissed test is the student's and is never touched.
-- 2. claim_pending_items no longer leases items of users who cannot be parsed now: no active Google connection, or
--    today's (UTC) background parses already at the per-user cap.

drop function public.upsert_detected_test(uuid, uuid, uuid, text, text, date, real);

-- Inserts a detected test candidate for one of the user's items, only while the item's content_hash is still
-- p_hash (the content that was parsed); on conflict updates title, test_date and confidence only while the test is
-- still a candidate. After a rehash it does nothing.
create function public.upsert_detected_test(
  p_user uuid,
  p_source_item_id uuid,
  p_course_id uuid,
  p_course_label text,
  p_title text,
  p_test_date date,
  p_confidence real,
  p_hash text
) returns void
language sql
security definer
set search_path = public
as $$
  insert into public.tests as t
    (user_id, title, test_date, course_label, status, source, confidence, course_id, source_item_id)
  select p_user, p_title, p_test_date, p_course_label, 'candidate', 'detected', p_confidence, p_course_id, i.id
  from public.classroom_items i
  where i.id = p_source_item_id and i.user_id = p_user and i.content_hash = p_hash
    and (p_course_id is null
      or exists (select 1 from public.courses c where c.id = p_course_id and c.user_id = p_user))
  on conflict (source_item_id) do update set
    title = excluded.title,
    test_date = excluded.test_date,
    confidence = excluded.confidence
  where t.status = 'candidate' and t.user_id = p_user
$$;

-- Deletes the user's still-candidate detected test for an item whose current content (p_hash) yielded no test.
-- Does nothing after a rehash, for another user's item, or for a confirmed or dismissed test.
create function public.clear_detected_candidate(p_user uuid, p_source_item_id uuid, p_hash text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.tests t
  where t.source_item_id = p_source_item_id
    and t.user_id = p_user
    and t.status = 'candidate'
    and t.source = 'detected'
    and exists (
      select 1 from public.classroom_items i
      where i.id = p_source_item_id and i.user_id = p_user and i.content_hash = p_hash
    )
$$;

drop function public.claim_pending_items(int, uuid, timestamptz);

-- Takes the 10-minute parse lease on up to p_limit pending items, newest posted first, skipping rows another claim
-- holds. Only items of users with an active Google connection whose background parses today (UTC of p_now) are
-- below p_cap.
create function public.claim_pending_items(p_limit int, p_user uuid, p_now timestamptz, p_cap int)
returns setof uuid
language sql
security definer
set search_path = public
as $$
  with picked as (
    select i.id from public.classroom_items i
    where i.parse_status = 'pending'
      and (i.parse_started_at is null or i.parse_started_at < p_now - interval '10 minutes')
      and (p_user is null or i.user_id = p_user)
      and exists (
        select 1 from public.google_connections g where g.user_id = i.user_id and g.status = 'active'
      )
      and coalesce((
        select u.parses from public.background_ai_usage u
        where u.user_id = i.user_id and u.usage_date = (p_now at time zone 'UTC')::date
      ), 0) < p_cap
    order by i.posted_at desc
    limit p_limit
    for update of i skip locked
  )
  update public.classroom_items i set parse_started_at = p_now
  from picked
  where i.id = picked.id
  returning i.id
$$;

revoke execute on function public.upsert_detected_test(uuid, uuid, uuid, text, text, date, real, text) from public, anon, authenticated;
grant execute on function public.upsert_detected_test(uuid, uuid, uuid, text, text, date, real, text) to service_role;
revoke execute on function public.clear_detected_candidate(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.clear_detected_candidate(uuid, uuid, text) to service_role;
revoke execute on function public.claim_pending_items(int, uuid, timestamptz, int) from public, anon, authenticated;
grant execute on function public.claim_pending_items(int, uuid, timestamptz, int) to service_role;
