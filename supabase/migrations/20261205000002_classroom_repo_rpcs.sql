-- Service-role functions behind the classroom repo, for the writes PostgREST cannot express in one call:
-- change-aware item upserts, the narrow assignment/test upserts, turned-in marking and the attempt counter.
-- Each takes the owning user and only touches that user's rows (the caller bypasses RLS).

-- Upserts a user's synced items (p_items: [{kind, classroom_id, course_id, title, body, due_at, posted_at, link,
-- content_hash}], no duplicate (kind, classroom_id)). A new item, or one whose content_hash changed, goes back to
-- pending parse (attempts 0, lease cleared) and reports changed; an unchanged one keeps its parse state.
-- Every course_id must be one of the user's courses (23503 otherwise, nothing written).
create function public.upsert_classroom_items(p_user uuid, p_items jsonb)
returns table (id uuid, kind text, classroom_id text, changed boolean)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if exists (
    select 1 from jsonb_to_recordset(p_items) as r(course_id uuid)
    where not exists (select 1 from public.courses c where c.id = r.course_id and c.user_id = p_user)
  ) then
    raise exception 'course does not belong to the user' using errcode = '23503';
  end if;

  return query
  with input as (
    select * from jsonb_to_recordset(p_items) as r(
      kind text, classroom_id text, course_id uuid, title text, body text,
      due_at timestamptz, posted_at timestamptz, link text, content_hash text)
  ),
  -- The pre-statement snapshot: what each item's hash was before this upsert.
  old as (
    select i.kind, i.classroom_id, i.content_hash
    from public.classroom_items i
    join input x on i.user_id = p_user and i.kind = x.kind and i.classroom_id = x.classroom_id
  ),
  up as (
    insert into public.classroom_items as i
      (user_id, course_id, classroom_id, kind, title, body, due_at, posted_at, link, content_hash)
    select p_user, x.course_id, x.classroom_id, x.kind, x.title, coalesce(x.body, ''), x.due_at, x.posted_at, x.link,
      x.content_hash
    from input x
    on conflict (user_id, kind, classroom_id) do update set
      course_id = excluded.course_id,
      title = excluded.title,
      body = excluded.body,
      due_at = excluded.due_at,
      posted_at = excluded.posted_at,
      link = excluded.link,
      content_hash = excluded.content_hash,
      parse_status = case when i.content_hash = excluded.content_hash then i.parse_status else 'pending' end,
      parse_attempts = case when i.content_hash = excluded.content_hash then i.parse_attempts else 0 end,
      parse_started_at = case when i.content_hash = excluded.content_hash then i.parse_started_at else null end
    returning i.id, i.kind, i.classroom_id, i.content_hash
  )
  select up.id, up.kind, up.classroom_id, old.content_hash is distinct from up.content_hash
  from up
  left join old on old.kind = up.kind and old.classroom_id = up.classroom_id;
end;
$$;

-- Upserts synced assignments (p_rows: [{source_item_id, course_id, course_label, title, due_at}]). Inserts
-- source='classroom'; on conflict updates only title, due_at, course_label and course_id, never hidden_at or
-- completed_at, and never a row the student hid (sync never touches a hidden assignment). Rows whose item or
-- course is not the user's are skipped.
create function public.upsert_classroom_assignments(p_user uuid, p_rows jsonb)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.assignments as a (user_id, source, source_item_id, course_id, course_label, title, due_at)
  select p_user, 'classroom', r.source_item_id, r.course_id, r.course_label, r.title, r.due_at
  from jsonb_to_recordset(p_rows) as r(source_item_id uuid, course_id uuid, course_label text, title text, due_at timestamptz)
  join public.classroom_items i on i.id = r.source_item_id and i.user_id = p_user
  where r.course_id is null
     or exists (select 1 from public.courses c where c.id = r.course_id and c.user_id = p_user)
  on conflict (source_item_id) do update set
    title = excluded.title,
    due_at = excluded.due_at,
    course_label = excluded.course_label,
    course_id = excluded.course_id
  where a.user_id = p_user and a.hidden_at is null
$$;

-- Marks the user's items turned in (p_items: [{source_item_id, turned_in_at}]). An item is marked only if it is
-- not marked yet and has a visible (not hidden) synced assignment; that assignment is completed where
-- completed_at is still null. An item marked before is left alone, so a student who unchecked "done" stays
-- unchecked on later syncs; an item with no assignment yet stays unmarked, so the assignment a later sync creates
-- is still completed the first time it is seen turned in. A hidden assignment is never touched.
create function public.mark_turned_in(p_user uuid, p_items jsonb)
returns void
language sql
security definer
set search_path = public
as $$
  with input as (
    select distinct on (r.source_item_id) r.source_item_id, r.turned_in_at
    from jsonb_to_recordset(p_items) as r(source_item_id uuid, turned_in_at timestamptz)
    order by r.source_item_id, r.turned_in_at
  ),
  marked as (
    update public.classroom_items i set turned_in_at = x.turned_in_at
    from input x
    where i.id = x.source_item_id and i.user_id = p_user and i.turned_in_at is null
      and exists (
        select 1 from public.assignments a
        where a.source_item_id = i.id and a.user_id = p_user and a.hidden_at is null
      )
    returning i.id, i.turned_in_at
  )
  update public.assignments a set completed_at = m.turned_in_at
  from marked m
  where a.source_item_id = m.id and a.user_id = p_user and a.completed_at is null and a.hidden_at is null
$$;

-- Counts a failed parse attempt and clears the parse lease, only while the item still has the content that was
-- claimed (p_hash); returns the new count. After a rehash it is a no-op (the sync already reset attempts and the
-- lease, which may now be a newer worker's) and returns the current count; 0 if the item is gone.
create function public.bump_parse_attempt(p_item uuid, p_hash text)
returns int
language sql
security definer
set search_path = public
as $$
  with bumped as (
    update public.classroom_items set parse_attempts = parse_attempts + 1, parse_started_at = null
    where id = p_item and content_hash = p_hash
    returning parse_attempts
  )
  select coalesce(
    (select parse_attempts from bumped),
    (select i.parse_attempts from public.classroom_items i where i.id = p_item),
    0
  )
$$;

-- Inserts a detected test candidate for one of the user's items; on conflict updates title, test_date and
-- confidence only while the test is still a candidate (a confirmed or dismissed test is the student's).
create function public.upsert_detected_test(
  p_user uuid,
  p_source_item_id uuid,
  p_course_id uuid,
  p_course_label text,
  p_title text,
  p_test_date date,
  p_confidence real
) returns void
language sql
security definer
set search_path = public
as $$
  insert into public.tests as t
    (user_id, title, test_date, course_label, status, source, confidence, course_id, source_item_id)
  select p_user, p_title, p_test_date, p_course_label, 'candidate', 'detected', p_confidence, p_course_id, i.id
  from public.classroom_items i
  where i.id = p_source_item_id and i.user_id = p_user
    and (p_course_id is null
      or exists (select 1 from public.courses c where c.id = p_course_id and c.user_id = p_user))
  on conflict (source_item_id) do update set
    title = excluded.title,
    test_date = excluded.test_date,
    confidence = excluded.confidence
  where t.status = 'candidate' and t.user_id = p_user
$$;

revoke execute on function public.upsert_classroom_items(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.upsert_classroom_items(uuid, jsonb) to service_role;
revoke execute on function public.upsert_classroom_assignments(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.upsert_classroom_assignments(uuid, jsonb) to service_role;
revoke execute on function public.mark_turned_in(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.mark_turned_in(uuid, jsonb) to service_role;
revoke execute on function public.bump_parse_attempt(uuid, text) from public, anon, authenticated;
grant execute on function public.bump_parse_attempt(uuid, text) to service_role;
revoke execute on function public.upsert_detected_test(uuid, uuid, uuid, text, text, date, real) from public, anon, authenticated;
grant execute on function public.upsert_detected_test(uuid, uuid, uuid, text, text, date, real) to service_role;
