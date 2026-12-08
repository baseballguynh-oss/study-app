-- Keeps the titles and links of Classroom attachments (classroom_items.materials, added in 20261207000001_help.sql).
-- Redefines upsert_classroom_items so each item's `materials` (a jsonb array of {title, link}) is written on insert
-- and on update; a missing or null key means '[]'. Everything else is unchanged from 20261205000002.

create or replace function public.upsert_classroom_items(p_user uuid, p_items jsonb)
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
      due_at timestamptz, posted_at timestamptz, link text, content_hash text, materials jsonb)
  ),
  -- The pre-statement snapshot: what each item's hash was before this upsert.
  old as (
    select i.kind, i.classroom_id, i.content_hash
    from public.classroom_items i
    join input x on i.user_id = p_user and i.kind = x.kind and i.classroom_id = x.classroom_id
  ),
  up as (
    insert into public.classroom_items as i
      (user_id, course_id, classroom_id, kind, title, body, due_at, posted_at, link, content_hash, materials)
    select p_user, x.course_id, x.classroom_id, x.kind, x.title, coalesce(x.body, ''), x.due_at, x.posted_at, x.link,
      x.content_hash, coalesce(x.materials, '[]'::jsonb)
    from input x
    on conflict (user_id, kind, classroom_id) do update set
      course_id = excluded.course_id,
      title = excluded.title,
      body = excluded.body,
      due_at = excluded.due_at,
      posted_at = excluded.posted_at,
      link = excluded.link,
      materials = excluded.materials,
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

-- create or replace keeps the existing grants; restated so the file is self-evident.
revoke execute on function public.upsert_classroom_items(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.upsert_classroom_items(uuid, jsonb) to service_role;
