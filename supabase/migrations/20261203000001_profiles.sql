create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  timezone text,
  age_confirmed_at timestamptz,
  onboarded_at timestamptz,
  email_opt_in boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Supabase grants API roles everything by default; narrow it explicitly.
-- Rows are created only by the trigger below, never by API roles.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to anon; -- no anon policy, so RLS returns no rows
grant select on public.profiles to authenticated;
-- Students may edit only these columns; age_confirmed_at / onboarded_at are
-- written by the service role so the age gate cannot be skipped via the API.
grant update (display_name, timezone, email_opt_in) on public.profiles to authenticated;

create policy profiles_select_own on public.profiles
  for select to authenticated using (id = auth.uid());

create policy profiles_update_own on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

create function public.handle_new_user() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
