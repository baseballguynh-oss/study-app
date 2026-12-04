-- Tests (calendar dates) and assignments (due instants) for the study planner.
create function public.set_updated_at() returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end
$$;

create table public.tests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120 and title !~ '[[:cntrl:]]'),
  test_date date not null,
  course_label text check (course_label is null or char_length(course_label) between 1 and 80),
  status text not null default 'confirmed' check (status in ('candidate', 'confirmed', 'dismissed')),
  source text not null default 'manual' check (source in ('manual', 'detected')),
  confidence real check (confidence is null or (confidence >= 0 and confidence <= 1)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not (source = 'manual' and status = 'candidate'))
);

create index tests_user_date_idx on public.tests (user_id, test_date);

create trigger tests_set_updated_at
  before update on public.tests
  for each row execute function public.set_updated_at();

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200 and title !~ '[[:cntrl:]]'),
  due_at timestamptz not null,
  course_label text check (course_label is null or char_length(course_label) between 1 and 80),
  source text not null default 'manual' check (source in ('manual', 'classroom')),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index assignments_user_due_idx on public.assignments (user_id, due_at);

create trigger assignments_set_updated_at
  before update on public.assignments
  for each row execute function public.set_updated_at();

alter table public.tests enable row level security;
alter table public.assignments enable row level security;

-- Supabase grants API roles everything by default; narrow it explicitly. anon gets nothing.
revoke all on public.tests, public.assignments from anon, authenticated;
grant all on public.tests, public.assignments to service_role;

-- source, confidence and (on insert) status are written only by the service role (detection pipeline).
grant select, delete on public.tests to authenticated;
grant insert (user_id, title, test_date, course_label) on public.tests to authenticated;
grant update (title, test_date, course_label, status) on public.tests to authenticated;

grant select, delete on public.assignments to authenticated;
grant insert (user_id, title, due_at, course_label) on public.assignments to authenticated;
grant update (title, due_at, course_label, completed_at) on public.assignments to authenticated;

create policy tests_select_own on public.tests
  for select to authenticated using (user_id = auth.uid());
create policy tests_insert_own on public.tests
  for insert to authenticated
  with check (user_id = auth.uid() and status = 'confirmed' and source = 'manual');
create policy tests_update_own on public.tests
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and status in ('confirmed', 'dismissed'));
create policy tests_delete_own on public.tests
  for delete to authenticated using (user_id = auth.uid());

create policy assignments_select_own on public.assignments
  for select to authenticated using (user_id = auth.uid());
create policy assignments_insert_own on public.assignments
  for insert to authenticated with check (user_id = auth.uid());
create policy assignments_update_own on public.assignments
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy assignments_delete_own on public.assignments
  for delete to authenticated using (user_id = auth.uid());
