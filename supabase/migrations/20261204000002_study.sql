-- Decks, flashcards (FSRS schedule state), review logs, and the atomic record_review RPC.
create table public.decks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  test_id uuid references public.tests (id) on delete set null,
  title text not null check (char_length(title) between 1 and 100 and title !~ '[[:cntrl:]]'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index decks_user_idx on public.decks (user_id);
create index decks_test_idx on public.decks (test_id);

create trigger decks_set_updated_at
  before update on public.decks
  for each row execute function public.set_updated_at();

-- Schedule columns mirror ts-fsrs; their defaults equal createEmptyCard(now).
create table public.cards (
  id uuid primary key default gen_random_uuid(),
  deck_id uuid not null references public.decks (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  front text not null check (char_length(front) between 1 and 2000 and btrim(front) <> '' and front !~ '[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]'),
  back text not null check (char_length(back) between 1 and 2000 and btrim(back) <> '' and back !~ '[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]'),
  due timestamptz not null default now(),
  stability float8 not null default 0,
  difficulty float8 not null default 0,
  scheduled_days int not null default 0,
  learning_steps int not null default 0,
  reps int not null default 0,
  lapses int not null default 0,
  state smallint not null default 0 check (state between 0 and 3),
  last_review timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index cards_user_due_idx on public.cards (user_id, due);
create index cards_deck_idx on public.cards (deck_id);

create trigger cards_set_updated_at
  before update on public.cards
  for each row execute function public.set_updated_at();

create table public.review_logs (
  id bigint generated always as identity primary key,
  card_id uuid not null references public.cards (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  rating smallint not null check (rating between 1 and 4),
  state smallint not null check (state between 0 and 3),
  due timestamptz not null,
  stability float8 not null,
  difficulty float8 not null,
  scheduled_days int not null,
  learning_steps int not null,
  reviewed_at timestamptz not null
);

create index review_logs_card_idx on public.review_logs (card_id);
create index review_logs_user_reviewed_idx on public.review_logs (user_id, reviewed_at);

alter table public.decks enable row level security;
alter table public.cards enable row level security;
alter table public.review_logs enable row level security;

revoke all on public.decks, public.cards, public.review_logs from anon, authenticated;
grant all on public.decks, public.cards, public.review_logs to service_role;
-- The identity sequence is writable by default (setval could exhaust it); only the service role may use it.
revoke all on sequence public.review_logs_id_seq from anon, authenticated;
grant all on sequence public.review_logs_id_seq to service_role;

grant select, delete on public.decks to authenticated;
grant insert (user_id, title, test_id) on public.decks to authenticated;
grant update (title, test_id) on public.decks to authenticated;

-- Schedule fields are written only through record_review (service role).
grant select, delete on public.cards to authenticated;
grant insert (deck_id, user_id, front, back) on public.cards to authenticated;
grant update (front, back) on public.cards to authenticated;

grant select on public.review_logs to authenticated;

create policy decks_select_own on public.decks
  for select to authenticated using (user_id = auth.uid());
create policy decks_insert_own on public.decks
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and (test_id is null or exists (select 1 from public.tests t where t.id = test_id and t.user_id = auth.uid()))
  );
create policy decks_update_own on public.decks
  for update to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and (test_id is null or exists (select 1 from public.tests t where t.id = test_id and t.user_id = auth.uid()))
  );
create policy decks_delete_own on public.decks
  for delete to authenticated using (user_id = auth.uid());

create policy cards_select_own on public.cards
  for select to authenticated using (user_id = auth.uid());
create policy cards_insert_own on public.cards
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.decks d where d.id = deck_id and d.user_id = auth.uid())
  );
create policy cards_update_own on public.cards
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy cards_delete_own on public.cards
  for delete to authenticated using (user_id = auth.uid());

create policy review_logs_select_own on public.review_logs
  for select to authenticated using (user_id = auth.uid());

-- Atomically advance a card's schedule and append its review log. The conditional update is the guard:
-- under READ COMMITTED a concurrent second update waits for the first to commit, re-checks
-- reps = p_expected_reps against the new row, and matches nothing, so only one grade is recorded.
create function public.record_review(
  p_user uuid,
  p_card uuid,
  p_expected_reps int,
  p_next jsonb,
  p_log jsonb
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if (p_next->>'reps')::int is distinct from p_expected_reps + 1 then
    raise exception 'invalid reps: expected %, got %', p_expected_reps + 1, p_next->>'reps';
  end if;

  update public.cards set
    due = (p_next->>'due')::timestamptz,
    stability = (p_next->>'stability')::float8,
    difficulty = (p_next->>'difficulty')::float8,
    scheduled_days = (p_next->>'scheduled_days')::int,
    learning_steps = (p_next->>'learning_steps')::int,
    reps = (p_next->>'reps')::int,
    lapses = (p_next->>'lapses')::int,
    state = (p_next->>'state')::smallint,
    last_review = (p_next->>'last_review')::timestamptz
  where id = p_card and user_id = p_user and reps = p_expected_reps
  returning id into v_id;

  if v_id is null then
    if exists (select 1 from public.cards where id = p_card and user_id = p_user) then
      return 'stale';
    end if;
    return 'not_found';
  end if;

  insert into public.review_logs
    (card_id, user_id, rating, state, due, stability, difficulty, scheduled_days, learning_steps, reviewed_at)
  values (
    p_card, p_user,
    (p_log->>'rating')::smallint,
    (p_log->>'state')::smallint,
    (p_log->>'due')::timestamptz,
    (p_log->>'stability')::float8,
    (p_log->>'difficulty')::float8,
    (p_log->>'scheduled_days')::int,
    (p_log->>'learning_steps')::int,
    (p_log->>'reviewed_at')::timestamptz
  );
  return 'recorded';
end;
$$;

revoke execute on function public.record_review(uuid, uuid, int, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.record_review(uuid, uuid, int, jsonb, jsonb) to service_role;
