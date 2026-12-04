# Plan 2 — Decks, Tests & Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Students can make flashcard decks, review them with FSRS spaced repetition, add tests and assignments by hand, confirm or dismiss detected test candidates, and see every due date and test in one dashboard. All of this works without Google Classroom.

**Architecture:** This continues Plan 1's pattern.
- Rules live in plain TypeScript modules that take a repo interface (`StudyRepo`, `PlannerRepo`), so they are unit-tested with fakes. Pages and server actions are thin adapters that call `requireStudent()` first.
- Ownership is enforced twice. Row-level security plus column grants mean a forged id can never reach another student's row. Reviews are written through one atomic Postgres function, so a card can't be graded twice.
- Time-zone logic is a set of pure helpers. Tests are calendar dates; assignment due times are instants.

**Tech Stack:** Same as Plan 1: Next.js 16.5 App Router, React 19, Supabase, Zod 4, Vitest 5, `pg` for DB tests. New: `ts-fsrs` **6.0.1** (exact pin).

**Spec:** `docs/superpowers/specs/2026-12-03-study-app-design.md`. This plan implements:
- §6.6, the free part: decks and cards CRUD, a deck optionally linked to a test, FSRS reviews, stored review logs.
- §6.3: manual add, plus the confirm / edit date / dismiss UI for candidates.
- §6.1 step 3: the app works with manual tests and assignments.
- The §2 goal of one view of every due date and test.
- The §9 tables those need.

Plan 1's code is on branch `plan-1-foundation` (PR #1). This plan branches from it as `plan-2-decks-tests`. Items carried forward for Plan 2 (`carry-forward.md` § Plan 2) are Task 2.

## Global Constraints

- **Free.** Everything in this plan is free for every student (spec §5.1). Add no paywall gate and no AI calls.
- **Next.js 16.** Request-time reads (cookies, Supabase) go inside `<Suspense>`. Route segment config (`dynamic`, `runtime`) is rejected by `cacheComponents`. `params` is a Promise and must be awaited. `proxy.ts` is not changed.
- **Server-side access check.** Every page or server action that touches student data calls `requireStudent()` (Task 2) on the server first. The user id always comes from the verified session, never from form data.
- **Tables.**
  - Every new table has RLS on, then `revoke all … from anon, authenticated`, then the smallest grants needed. This mirrors Plan 1 (the test shim copies Supabase's default privileges).
  - Students may write only the columns each task lists.
  - Every `security definer` function has `set search_path = public`. Execute is revoked from `public, anon, authenticated` and granted to `service_role`.
- **Dates and time zones.**
  - A **test** is a calendar date (`date`, `YYYY-MM-DD`) with no time.
  - An **assignment** is due at an instant (`timestamptz`). Manual entries take a date plus an optional time, default `23:59`, interpreted in the student's time zone.
  - "Today" and grouping by day use `profiles.timezone`. If it is missing or not a valid zone, they use `UTC` (same rule as Plan 1's credits).
- **FSRS.** Use `fsrs(generatorParameters({ enable_fuzz: false }))` from `ts-fsrs` and leave everything else at the defaults (request retention 0.9, maximum interval 36500 days, short-term steps on). On a new card at `now`, this gives:

  | Grade | Next due | State |
  |---|---|---|
  | Again | +1 min | Learning (1) |
  | Hard | +5 min 30 s | Learning (1) |
  | Good | +10 min | Learning (1) |
  | Easy | +8 days | Review (2) |

  Ratings are 1–4, states are 0–3 (New, Learning, Review, Relearning).
- **Limits.**
  - Deck title: 1–100 characters.
  - Card front and back: 1–2000 characters each. Newlines are allowed; other control characters are not.
  - Test title: 1–120. Assignment title: 1–200. Course label: 1–80 or empty.
  - Titles may not contain control characters.
- **Copy.** US English. Use the exact strings given in tasks.
- **TDD.** Every task writes its failing test first and watches it fail, then implements.

## Review Focus

1. **The same card graded twice** (double-click, two open tabs). The card advances once and one review log is written. The second request gets `stale`, and the UI moves on without an error. Tested in Task 4 (real concurrent DB connections) and Task 7.
2. **Missing or invalid profile time zone.** "Today", the past-date check and the dashboard's day groups fall back to UTC instead of throwing. Tested in Tasks 1, 8 and 10.
3. **A due time that falls in a daylight-saving change.** A time that doesn't exist (spring forward) or happens twice (fall back) still produces one predictable UTC instant. Tested in Task 1.
4. **A forged id from another student** (a deck, card or test id in a form field). Nothing is read or changed; the action reports not found. A deck can't be linked to someone else's test, and a card can't be added to someone else's deck. Tested in Tasks 3, 4 and 5.
5. **A late-night student.** At 11:30 pm in Los Angeles, UTC is already tomorrow. A test for "today" must not be rejected as past, and it must still show under Today on the dashboard. Tested in Tasks 8 and 10.

## File Structure

```
supabase/migrations/
  20261204000001_planner.sql          # tests, assignments, set_updated_at()
  20261204000002_study.sql            # decks, cards, review_logs, record_review()
supabase/tests/
  planner.db.test.ts
  study.db.test.ts
src/lib/
  time/local.ts                       # resolveTimeZone, localDateOf, addDays, isValidDateString, zonedDateTimeToUtc, dayLabel
  profile/student-time-zone.ts        # getStudentTimeZone()
  auth/page-access.ts                 # requireStudent()
  study/
    types.ts                          # Deck, DeckSummary, Card, CardSchedule, Grade, ReviewLogEntry, StudyRepo
    inputs.ts                         # validateDeck, validateCard + messages
    scheduler.ts                      # gradeCard()
    service.ts                        # deck/card/review use cases
    supabase-repo.ts                  # StudyRepo over Supabase
    test-fakes.ts                     # fakeStudyRepo()
  planner/
    types.ts                          # PlannerTest, Assignment, PlannerRepo
    inputs.ts                         # validateTest, validateAssignment + messages
    service.ts                        # test/assignment use cases
    dashboard.ts                      # buildDashboard(), candidatePrompt()
    supabase-repo.ts
    test-fakes.ts
src/app/(app)/                        # route group: shared nav and error page, URLs unchanged
  layout.tsx, error.tsx, nav.tsx
  dashboard/page.tsx (moved), dashboard/actions.ts (moved)
  decks/page.tsx, decks/actions.ts
  decks/[deckId]/page.tsx, decks/[deckId]/review/page.tsx, decks/[deckId]/review/review-session.tsx
  planner/page.tsx, planner/actions.ts
```

---

## Milestone D — Foundations and data

### Task 1: Local time helpers

**Files:**
- Create: `src/lib/time/local.ts`, `src/lib/time/local.test.ts`, `src/lib/profile/student-time-zone.ts`, `src/lib/profile/student-time-zone.test.ts`

**Interfaces:**
- Consumes: `isValidTimeZone(tz: string): boolean` from `src/lib/profile/timezone.ts`.
- Produces:
  - `resolveTimeZone(tz: string | null | undefined): string`
  - `localDateOf(instant: Date, timeZone: string): string` (`YYYY-MM-DD`)
  - `addDays(date: string, days: number): string`
  - `isValidDateString(s: string): boolean`
  - `zonedDateTimeToUtc(date: string, time: string, timeZone: string): Date` (`time` is `HH:MM`)
  - `dayLabel(date: string, today: string): string`
  - `getStudentTimeZone(supabase: SupabaseClient, userId: string): Promise<string>`, which throws on a query error

- [ ] **Step 1: Write the failing tests.** `local.test.ts`:

```ts
test("resolveTimeZone falls back to UTC", () => {
  expect(resolveTimeZone("America/Chicago")).toBe("America/Chicago");
  for (const bad of [null, undefined, "", "Mars/Olympus", "+05:00"]) expect(resolveTimeZone(bad)).toBe("UTC");
});
test("localDateOf uses the student's zone", () => {
  expect(localDateOf(new Date("2026-12-04T07:30:00Z"), "America/Los_Angeles")).toBe("2026-12-03");
  expect(localDateOf(new Date("2026-12-04T07:30:00Z"), "UTC")).toBe("2026-12-04");
});
test("addDays crosses months, years and leap days", () => {
  expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
});
test("isValidDateString rejects impossible dates", () => {
  expect(isValidDateString("2026-02-28")).toBe(true);
  for (const bad of ["2026-02-30", "2026-13-01", "26-1-1", "", "2026-02-28T00:00"]) expect(isValidDateString(bad)).toBe(false);
});
test.each([
  ["2026-12-10", "23:59", "America/Los_Angeles", "2026-12-11T07:59:00.000Z"],
  ["2026-07-01", "09:00", "UTC", "2026-07-01T09:00:00.000Z"],
  ["2027-03-14", "02:30", "America/New_York", "2027-03-14T07:30:00.000Z"], // missing hour -> moves forward
  ["2027-11-07", "01:30", "America/New_York", "2027-11-07T05:30:00.000Z"], // repeated hour -> earlier one
])("zonedDateTimeToUtc(%s %s %s)", (d, t, tz, want) => {
  expect(zonedDateTimeToUtc(d, t, tz).toISOString()).toBe(want);
});
test("dayLabel", () => {
  expect(dayLabel("2026-12-04", "2026-12-04")).toBe("Today");
  expect(dayLabel("2026-12-05", "2026-12-04")).toBe("Tomorrow");
  expect(dayLabel("2026-12-10", "2026-12-04")).toBe("Thursday, Dec 10");
});
```

  `student-time-zone.test.ts`: with a stub client whose `profiles` select returns `{ timezone: "America/Denver" }`, the result is `"America/Denver"`. A row with `{ timezone: null }` or no row returns `"UTC"`. A `{ error }` result rejects.

- [ ] **Step 2: Run** `npx vitest run src/lib/time src/lib/profile/student-time-zone.test.ts`. Expect FAIL (module not found).
- [ ] **Step 3: Implement.**
  - Use `Intl.DateTimeFormat` with `timeZone` and `formatToParts` for wall-clock fields.
  - `zonedDateTimeToUtc`: take the offset at the naive-UTC guess and the offset at the corrected instant. Keep the candidates whose local wall time equals the input. If several match, pick the earliest. If none match (the time falls in the skipped hour), use the offset in effect before the change.
  - `dayLabel` formats with `en-US`, `{ weekday: "long", month: "short", day: "numeric", timeZone: "UTC" }`, applied to the date at 12:00 UTC.
- [ ] **Step 4: Run** the same command. Expect PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(time): local date helpers with UTC fallback and DST-safe conversion"`

### Task 2: App shell, page access and error page

Covers both `carry-forward.md` § Plan 2 items: a server-side access check on every data page, and no raw error page during an outage.

**Files:**
- Create: `src/lib/auth/page-access.ts`, `src/lib/auth/page-access.test.ts`, `src/app/(app)/layout.tsx`, `src/app/(app)/nav.tsx`, `src/app/(app)/error.tsx`, `src/app/(app)/error.test.tsx`
- Move with `git mv` (URLs unchanged): `src/app/dashboard/{page.tsx,actions.ts,page.test.tsx}` → `src/app/(app)/dashboard/`
- Modify: `src/app/(app)/dashboard/page.tsx` so it uses `requireStudent()`

**Interfaces:**
- Consumes: `getUserAccess()` from `src/lib/supabase/server.ts`.
- Produces: `requireStudent(deps?: { getAccess?: () => Promise<UserAccess> }): Promise<string>`. It returns the user id, calls `redirect("/login")` when signed out and `redirect("/onboarding")` when not onboarded, and lets an outage throw.

- [ ] **Step 1: Write the failing tests.**
  - `page-access.test.ts`, with `next/navigation`'s `redirect` mocked to throw `new Error("REDIRECT:" + path)`:
    - `ok` resolves to the user id;
    - `signed_out` rejects with `REDIRECT:/login`;
    - `not_onboarded` rejects with `REDIRECT:/onboarding`;
    - when `getAccess` rejects with `Error("auth down")`, it rejects with `"auth down"` (no redirect).
  - `error.test.tsx`: it renders "Something went wrong loading this page. Please try again in a minute." and a "Try again" button. Clicking the button calls `reset`. The error's message is not rendered.
- [ ] **Step 2: Run** `npx vitest run src/lib/auth/page-access.test.ts "src/app/(app)"`. Expect FAIL.
- [ ] **Step 3: Implement.**
  - `layout.tsx` renders `<Nav />` above `children`, with no request-time reads.
  - `nav.tsx` has the links Dashboard (`/dashboard`), Decks (`/decks`), Tests & assignments (`/planner`) and Billing (`/settings/billing`), plus the existing sign-out form. Remove the duplicate Billing link and sign-out form from the dashboard page.
  - `error.tsx` is a `"use client"` component taking `{ reset }`.
  - The dashboard page calls `requireStudent()` inside its Suspense child.
- [ ] **Step 4: Run** `npm run test:unit && npm run build`. Expect PASS. The build lists `/dashboard` unchanged.
- [ ] **Step 5: Commit** `git commit -m "feat(app): shared app shell, requireStudent page guard, friendly error page"`

### Task 3: Tests and assignments tables

**Files:**
- Create: `supabase/migrations/20261204000001_planner.sql`, `supabase/tests/planner.db.test.ts`

**Interfaces:**
- Produces:
  - **`public.set_updated_at()`**, a trigger function that sets `updated_at = now()`.
  - **`public.tests`**, with columns:
    - `id uuid pk default gen_random_uuid()`
    - `user_id uuid not null references auth.users on delete cascade`
    - `title text not null`: 1–120 characters, no `[[:cntrl:]]`
    - `test_date date not null`
    - `course_label text`: null or 1–80 characters
    - `status text not null default 'confirmed'`: one of `candidate`, `confirmed`, `dismissed`
    - `source text not null default 'manual'`: one of `manual`, `detected`
    - `confidence real`: null or between 0 and 1
    - `created_at`, `updated_at`
    - check: `not (source = 'manual' and status = 'candidate')`
    - index on `(user_id, test_date)`
  - **`public.assignments`**, with columns:
    - `id`, `user_id` (same as `tests`)
    - `title text not null`: 1–200 characters, no control characters
    - `due_at timestamptz not null`
    - `course_label` (same rule as `tests`)
    - `source text not null default 'manual'`: one of `manual`, `classroom`
    - `completed_at timestamptz`
    - `created_at`, `updated_at`
    - index on `(user_id, due_at)`
  - **Grants to `authenticated`:**
    - `tests`: select; insert `(user_id, title, test_date, course_label)`; update `(title, test_date, course_label, status)`; delete.
    - `assignments`: select; insert `(user_id, title, due_at, course_label)`; update `(title, due_at, course_label, completed_at)`; delete.
    - `anon` gets nothing.
  - **Policies:** own rows only (`user_id = auth.uid()`). The insert checks on `tests` also require `status = 'confirmed' and source = 'manual'`. The update `with check` on `tests` requires `status in ('confirmed','dismissed')`.

- [ ] **Step 1: Write the failing tests** in `planner.db.test.ts`, using the `freshDb`, `insertUser`, `asUser` and `asService` helpers:
  - `"a student adds a manual test and reads only their own"`: each of A and B inserts one test as itself. A sees exactly one row, with `status='confirmed'` and `source='manual'`.
  - `"a student cannot insert a candidate or a detected test"`: as A, `insert … (user_id,title,test_date,status) …` → `/permission denied/`.
  - `"a student can confirm or dismiss but not reset to candidate"`: the service role inserts a candidate for A with `source='detected'`. As A, `update tests set status='confirmed'` succeeds. Setting `status='candidate'` → `/row-level security/`.
  - `"a student cannot touch another student's rows"`: as B, update and delete A's test and A's assignment. Both affect 0 rows, and A's rows are unchanged.
  - `"a student cannot insert a row for someone else"`: as B, insert with `user_id = A` → `/row-level security/`.
  - `"titles are validated"`: an empty title, a 121-character test title and a title containing `'\u0007'` each → `/check constraint/`.
  - `"assignments: mark complete and back"`: as A, set `completed_at = now()`, then set it to `null`. Both succeed. Updating `source` → `/permission denied/`.
  - `"anon sees nothing"`: `asUser(db, null)`, then `select * from tests` → `/permission denied/`.
  - `"updated_at moves on update"`.
- [ ] **Step 2: Run** `npm run test:db -- planner`. Expect FAIL (relation `tests` does not exist).
- [ ] **Step 3: Implement** the migration as specified above.
- [ ] **Step 4: Run** `npm run test:db`. Expect PASS, and Plan 1's 41 DB tests still pass.
- [ ] **Step 5: Commit** `git commit -m "feat(db): tests and assignments tables with owner-only RLS"`

### Task 4: Decks, cards, review logs and atomic review recording

**Files:**
- Create: `supabase/migrations/20261204000002_study.sql`, `supabase/tests/study.db.test.ts`

**Interfaces:**
- Consumes: `public.tests`, `public.set_updated_at()` (Task 3).
- Produces:
  - **`public.decks`**, with columns:
    - `id`, `user_id` (same as `tests`)
    - `test_id uuid references tests on delete set null`
    - `title text not null`: 1–100 characters, no control characters
    - `created_at`, `updated_at`
  - **`public.cards`**, with columns:
    - `id`
    - `deck_id uuid not null references decks on delete cascade`
    - `user_id uuid not null references auth.users on delete cascade`
    - `front`, `back`: `text not null`, 1–2000 characters, `btrim(x) <> ''`
    - `due timestamptz not null default now()`
    - `stability float8 not null default 0`
    - `difficulty float8 not null default 0`
    - `scheduled_days int not null default 0`
    - `learning_steps int not null default 0`
    - `reps int not null default 0`
    - `lapses int not null default 0`
    - `state smallint not null default 0`, between 0 and 3
    - `last_review timestamptz`
    - `created_at`, `updated_at`
    - indexes on `(user_id, due)` and `(deck_id)`
    - The column defaults equal `createEmptyCard(now)`.
  - **`public.review_logs`**, with columns:
    - `id bigint generated always as identity pk`
    - `card_id` (references `cards`, cascade)
    - `user_id` (references `auth.users`, cascade)
    - `rating smallint` (1–4), `state smallint` (0–3)
    - `due timestamptz`, `stability`, `difficulty`, `scheduled_days`, `learning_steps`
    - `reviewed_at timestamptz not null`
  - **Grants to `authenticated`:**
    - `decks`: select; insert `(user_id, title, test_id)`; update `(title, test_id)`; delete.
    - `cards`: select; insert `(deck_id, user_id, front, back)`; update `(front, back)`; delete.
    - `review_logs`: select only.
  - **Policies:** own rows only.
    - The insert and update checks on `decks` also require `test_id is null or exists (select 1 from tests t where t.id = test_id and t.user_id = auth.uid())`.
    - The insert check on `cards` also requires `exists (select 1 from decks d where d.id = deck_id and d.user_id = auth.uid())`.
  - **`public.record_review(p_user uuid, p_card uuid, p_expected_reps int, p_next jsonb, p_log jsonb) returns text`**, security definer, service role only:
    - It updates the card's schedule fields from `p_next`, where `id = p_card and user_id = p_user and reps = p_expected_reps`.
    - On success it inserts the log and returns `'recorded'`.
    - If the card exists for that user but `reps` differs, it returns `'stale'`. Otherwise it returns `'not_found'`.
    - It raises if `(p_next->>'reps')::int <> p_expected_reps + 1`.
    - The JSON keys are snake_case and match the column names. `p_log` has `rating`, `state`, `due`, `stability`, `difficulty`, `scheduled_days`, `learning_steps` and `reviewed_at`.

- [ ] **Step 1: Write the failing tests** in `study.db.test.ts`:
  - `"new card defaults are an FSRS new card"`: `state=0`, `reps=0`, `stability=0`, and `due` within 5 s of now.
  - `"a student cannot add a card to another student's deck"`: as B, insert into A's deck with `user_id=B` → `/row-level security/`.
  - `"a student cannot link a deck to another student's test"`: as B, insert a deck with A's `test_id` → `/row-level security/`.
  - `"students cannot write schedule fields or logs directly"`:
    - `update cards set due=now()` → `/permission denied/`
    - `insert into review_logs …` → `/permission denied/`
    - `select record_review(...)` as a student → `/permission denied/`
  - `"record_review advances once and logs once"`: as the service role, call it with `p_expected_reps=0` and `reps=1` in `p_next`. It returns `'recorded'`, the card has `reps=1` and the new `due`, and there is one log row.
  - `"a second grade with the same expected reps is stale"`: a second call with `p_expected_reps=0` returns `'stale'`, with no new log.
  - `"concurrent grades: exactly one wins"`: open 2 clients with `connectSameDb`, set the service role on each, and fire both calls with `Promise.all`. The results are `["recorded","stale"]` in either order, and there is 1 log.
  - `"record_review rejects another student's card"`: `p_user=B` with A's card returns `'not_found'`, and A's card is unchanged.
  - `"record_review rejects a reps jump"`: `reps=5` in `p_next` → `/reps/`.
  - `"deleting a test keeps its deck"`: `test_id` becomes null.
  - `"deleting a deck removes its cards and logs"`.
- [ ] **Step 2: Run** `npm run test:db -- study`. Expect FAIL.
- [ ] **Step 3: Implement** the migration. `record_review` needs no lock: the conditional `update … where reps = p_expected_reps … returning` is the guard, because a second concurrent update re-checks `reps` after the first commits. Set its execute grants per the Global Constraints.
- [ ] **Step 4: Run** `npm run test:db`. Expect PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(db): decks, cards, review logs and atomic record_review"`

### ✅ Milestone D review
A two-stage self-review: functional (against §6.6 and §9, and Review Focus 1–4 at the DB layer), then code quality.

---

## Milestone E — Decks and reviews

### Task 5: Study core: inputs, scheduler, service and repo

**Files:**
- Create: `src/lib/study/{types,inputs,scheduler,service,supabase-repo,test-fakes}.ts`, plus `inputs.test.ts`, `scheduler.test.ts` and `service.test.ts`
- Modify: `package.json` (add `"ts-fsrs": "6.0.1"`)

**Interfaces:**
- Consumes: the Task 4 tables and `record_review`.
- Produces (`types.ts`):

```ts
export type Grade = 1 | 2 | 3 | 4;               // Again, Hard, Good, Easy
export type CardState = 0 | 1 | 2 | 3;
export type CardSchedule = { due: string; stability: number; difficulty: number; scheduledDays: number;
  learningSteps: number; reps: number; lapses: number; state: CardState; lastReview: string | null };
export type Card = CardSchedule & { id: string; deckId: string; front: string; back: string };
export type Deck = { id: string; title: string; testId: string | null };
export type DeckSummary = Deck & { cardCount: number; dueCount: number; nextDueAt: string | null };
export type ReviewLogEntry = { rating: Grade; state: CardState; due: string; stability: number; difficulty: number;
  scheduledDays: number; learningSteps: number; reviewedAt: string };
export type ReviewOutcome = "recorded" | "stale" | "not_found";
export interface StudyRepo {
  listDecks(userId: string, now: Date): Promise<DeckSummary[]>;
  getDeck(userId: string, deckId: string, now: Date): Promise<DeckSummary | null>;
  createDeck(userId: string, input: { title: string; testId: string | null }): Promise<Deck | null>; // null: test not owned
  updateDeck(userId: string, deckId: string, input: { title: string; testId: string | null }): Promise<Deck | null>;
  deleteDeck(userId: string, deckId: string): Promise<boolean>;
  listCards(userId: string, deckId: string): Promise<Card[]>;
  addCard(userId: string, deckId: string, input: { front: string; back: string }): Promise<Card | null>;
  updateCard(userId: string, cardId: string, input: { front: string; back: string }): Promise<Card | null>;
  deleteCard(userId: string, cardId: string): Promise<boolean>;
  getCard(userId: string, cardId: string): Promise<Card | null>;
  dueCards(userId: string, deckId: string, now: Date, limit: number): Promise<Card[]>; // due <= now, oldest first
  recordReview(userId: string, cardId: string, expectedReps: number, next: CardSchedule, log: ReviewLogEntry): Promise<ReviewOutcome>;
}
```

  - `inputs.ts`:
    - `validateDeck({ title, testId })` returns `{ ok: true, value } | { ok: false, error: "TITLE_REQUIRED" | "TITLE_TOO_LONG" | "INVALID_TEXT" }`. An empty `testId` becomes `null`.
    - `validateCard({ front, back })` returns errors `"FRONT_REQUIRED" | "BACK_REQUIRED" | "TEXT_TOO_LONG" | "INVALID_TEXT"`.
    - Both trim their input.
    - `STUDY_MESSAGES` maps each code to its text:

      | Code | Message |
      |---|---|
      | `TITLE_REQUIRED` | "Give the deck a name." |
      | `TITLE_TOO_LONG` | "Deck names can be up to 100 characters." |
      | `FRONT_REQUIRED` | "The front of the card can't be empty." |
      | `BACK_REQUIRED` | "The back of the card can't be empty." |
      | `TEXT_TOO_LONG` | "Each side can be up to 2,000 characters." |
      | `INVALID_TEXT` | "Remove hidden special characters and try again." |
      | `NOT_FOUND` | "That item no longer exists." |
  - `scheduler.ts`: `gradeCard(card: CardSchedule, grade: Grade, now: Date): { next: CardSchedule; log: ReviewLogEntry }`, wrapping ts-fsrs per the Global Constraints.
  - `service.ts`, where each call takes `(repo: StudyRepo, userId: string, …)`:
    - `createDeck`, `updateDeck`, `addCard` and `updateCard` return `{ ok: true, value } | { ok: false, error: <validation code> | "NOT_FOUND" }`.
    - `deleteDeck` and `deleteCard` return `{ ok: boolean }`.
    - `reviewCard(repo, userId, cardId, expectedReps, grade, now): Promise<ReviewOutcome>`: if the card is missing it returns `not_found`; if `card.reps !== expectedReps` it returns `stale`; otherwise it calls `gradeCard`, then `repo.recordReview`.
  - `supabase-repo.ts`: `supabaseStudyRepo(userClient: SupabaseClient, adminClient: SupabaseClient): StudyRepo`.
    - Every method uses `userClient` (RLS applies), except `recordReview`, which calls the RPC through `adminClient` with `p_user = userId`.
    - It maps snake_case to camelCase, and throws on any Supabase error.
  - `test-fakes.ts`: `fakeStudyRepo(seed?)`, an in-memory store that enforces ownership the same way RLS does. Its `recordReview` compares `reps` synchronously.

- [ ] **Step 1: Write the failing tests.**
  - `inputs.test.ts`:
    - `"  Bio  "` becomes `"Bio"`;
    - `""` → `TITLE_REQUIRED`;
    - a 101-character title → `TITLE_TOO_LONG`;
    - `"a\u0007"` → `INVALID_TEXT`;
    - card text `"line1\nline2"` is accepted, `"   "` → `FRONT_REQUIRED`, a 2001-character side → `TEXT_TOO_LONG`.
  - `scheduler.test.ts`: on a new schedule (`state 0`, `reps 0`, `due = now`) at `now = 2026-12-04T12:00:00Z`:
    - Again → due `12:01:00Z`, state 1;
    - Hard → `12:05:30Z`, state 1;
    - Good → `12:10:00Z`, state 1;
    - Easy → `2026-12-12T12:00:00.000Z`, state 2;
    - every result has `reps` 1, `log.rating === grade`, `log.state === 0` and `log.reviewedAt === now.toISOString()`;
    - grading Good again at the new due date gives state 2 and a due date later than the first.
  - `service.test.ts`, using `fakeStudyRepo`:
    - creating a deck as B with A's `testId` → `NOT_FOUND`;
    - `addCard` to A's deck as B → `NOT_FOUND`, and A's deck is unchanged;
    - `reviewCard` records once;
    - a repeat with the same `expectedReps` → `stale`;
    - an unknown card → `not_found`;
    - two `reviewCard` calls run with `Promise.all` give exactly one `recorded`.
- [ ] **Step 2: Run** `npx vitest run src/lib/study`. Expect FAIL.
- [ ] **Step 3: Implement** the modules above. Run `npm i ts-fsrs@6.0.1 --save-exact`.
- [ ] **Step 4: Run** `npx vitest run src/lib/study && npm run typecheck`. Expect PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(study): FSRS scheduler, deck/card validation, study service and repo"`

### Task 6: Deck pages

**Files:**
- Create: `src/app/(app)/decks/page.tsx`, `src/app/(app)/decks/actions.ts`, `src/app/(app)/decks/[deckId]/page.tsx`, `src/app/(app)/decks/deck-forms.tsx`, `src/app/(app)/decks/deck-forms.test.tsx`

**Interfaces:**
- Consumes: `requireStudent` (Task 2); `supabaseStudyRepo`, the service functions and `STUDY_MESSAGES` (Task 5); `createSupabaseServerClient`, `createSupabaseAdminClient`.
- Produces: server actions in `decks/actions.ts`, each `(prev: FormState, formData: FormData) => Promise<FormState>` with `FormState = { error: string | null }`:
  - `createDeckAction`: fields `title`, `testId`; redirects to `/decks/<id>`.
  - `updateDeckAction`: fields `deckId`, `title`, `testId`.
  - `deleteDeckAction`: field `deckId`; redirects to `/decks`.
  - `addCardAction`: fields `deckId`, `front`, `back`. On success it clears the form and keeps focus on Front.
  - `updateCardAction`: fields `cardId`, `front`, `back`.
  - `deleteCardAction`: field `cardId`.
  - Each action calls `requireStudent()`, the matching service function, then `revalidatePath`. A failure returns its message from `STUDY_MESSAGES`.

- [ ] **Step 1: Write the failing test.** `deck-forms.test.tsx` renders the client forms with a stubbed action that returns `{ error: "Give the deck a name." }`, and asserts:
  - the error shows in a `role="alert"` region;
  - the Add card form has Front and Back `textarea`s with `maxLength={2000}`;
  - the link-to-test `select` lists the passed upcoming tests plus "No test".
- [ ] **Step 2: Run** `npx vitest run "src/app/(app)/decks"`. Expect FAIL.
- [ ] **Step 3: Implement.**
  - `/decks` lists `DeckSummary` cards, each showing the title, "{cardCount} cards · {dueCount} due" and a Review button (disabled when `dueCount` is 0). It also has a New deck form.
  - `/decks/[deckId]` awaits `params`, calls `notFound()` when `getDeck` returns null, and shows:
    - the rename form and test link (upcoming confirmed tests from `PlannerRepo` are not available yet, so pass `[]` until Task 8 wires them in, and leave a `// wired in Task 8` comment);
    - the card list with edit and delete;
    - the Add card form;
    - Delete deck behind a `confirm()` ("Delete this deck and all its cards?").
  - All request-time reads go inside `<Suspense>`.
- [ ] **Step 4: Run** `npm run test:unit && npm run build`. Expect PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(decks): deck list, deck detail and card editing"`

### Task 7: Review session

**Files:**
- Create: `src/app/(app)/decks/[deckId]/review/page.tsx`, `review-session.tsx`, `review-session.test.tsx`, `actions.ts`

**Interfaces:**
- Consumes: `reviewCard`, `StudyRepo.dueCards` and `getDeck` (Task 5); `requireStudent`.
- Produces: `gradeCardAction(input: { cardId: string; expectedReps: number; grade: Grade }): Promise<ReviewOutcome>`. It validates `grade ∈ {1,2,3,4}` and `expectedReps` as a non-negative integer (anything else returns `"not_found"`), and uses `new Date()` as `now`.

- [ ] **Step 1: Write the failing tests** in `review-session.test.tsx`, with a stubbed `grade` prop and `@testing-library/user-event`:
  - `"shows the front, reveals the back, then grades"`: before Show answer, the Again, Hard, Good and Easy buttons are absent. After it, all four are present.
  - `"buttons are disabled while a grade is in flight"`: the stub resolves after a tick. A double click on Good calls the stub once.
  - `"keyboard: space reveals, 1-4 grade"`.
  - `"stale moves on quietly"`: the stub returns `"stale"`. The next card shows, plus the toast "This card was already reviewed in another tab."
  - `"finishing the batch asks for more"`: after the last card, `onBatchDone` is called (the page calls `router.refresh()` there).
  - `"empty state"`: with `cards=[]` and `nextDueAt="2026-12-05T15:00:00Z"`, `timeZone="America/Chicago"`, it renders "All caught up! Next card is due Saturday, Dec 5 at 9:00 AM." With `nextDueAt=null` it renders "This deck has no cards yet." and a link to add cards.
- [ ] **Step 2: Run** `npx vitest run "src/app/(app)/decks/[deckId]/review"`. Expect FAIL.
- [ ] **Step 3: Implement.**
  - The page loads `getDeck(userId, deckId, now)` (`notFound()` if null; its `nextDueAt` feeds the empty state), up to **20** due cards, and the student's time zone (`getStudentTimeZone`).
  - `ReviewSession` is a client component taking `{ deckTitle, cards, nextDueAt, timeZone, grade, onBatchDone }` and keeps a `pending` flag.
  - A `not_found` result is treated like `stale`, but with no toast.
- [ ] **Step 4: Run** `npm run test:unit && npm run build`. Expect PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(decks): FSRS review session with double-submit protection"`

### ✅ Milestone E review
A two-stage self-review: functional (§6.6 free part end to end, Review Focus 1 and 4), then code quality.

---

## Milestone F — Tests, assignments and the dashboard

### Task 8: Planner core: inputs, service and repo

**Files:**
- Create: `src/lib/planner/{types,inputs,service,supabase-repo,test-fakes}.ts`, plus `inputs.test.ts` and `service.test.ts`
- Modify: `src/app/(app)/decks/[deckId]/page.tsx` so it passes upcoming confirmed tests to the test-link select (removes Task 6's placeholder)

**Interfaces:**
- Consumes: Task 1's helpers and Task 3's tables.
- Produces (`types.ts`):

```ts
export type TestStatus = "candidate" | "confirmed" | "dismissed";
export type PlannerTest = { id: string; title: string; testDate: string; courseLabel: string | null;
  status: TestStatus; source: "manual" | "detected"; confidence: number | null };
export type Assignment = { id: string; title: string; dueAt: string; courseLabel: string | null;
  completedAt: string | null; source: "manual" | "classroom" };
export interface PlannerRepo {
  listTests(userId: string, opts: { fromDate: string; statuses: TestStatus[] }): Promise<PlannerTest[]>; // by testDate
  createTest(userId: string, input: { title: string; testDate: string; courseLabel: string | null }): Promise<PlannerTest>;
  updateTest(userId: string, id: string, input: { title: string; testDate: string; courseLabel: string | null }): Promise<PlannerTest | null>;
  setTestStatus(userId: string, id: string, status: "confirmed" | "dismissed"): Promise<PlannerTest | null>;
  deleteTest(userId: string, id: string): Promise<boolean>;
  listAssignments(userId: string, opts: { dueFrom: string }): Promise<Assignment[]>; // dueAt >= dueFrom, by dueAt
  createAssignment(userId: string, input: { title: string; dueAt: string; courseLabel: string | null }): Promise<Assignment>;
  updateAssignment(userId: string, id: string, input: { title: string; dueAt: string; courseLabel: string | null }): Promise<Assignment | null>;
  setAssignmentCompleted(userId: string, id: string, completedAt: string | null): Promise<Assignment | null>;
  deleteAssignment(userId: string, id: string): Promise<boolean>;
}
```

  - `inputs.ts`:
    - `validateTest({ title, testDate, courseLabel }, today: string)` returns the codes `TITLE_REQUIRED`, `TITLE_TOO_LONG`, `INVALID_TEXT`, `INVALID_DATE`, `DATE_IN_PAST` (`testDate < today`), `DATE_TOO_FAR` (`testDate > addDays(today, 365)`) and `COURSE_TOO_LONG`.
    - `validateAssignment({ title, dueDate, dueTime, courseLabel }, timeZone: string)` returns `TITLE_REQUIRED`, `TITLE_TOO_LONG`, `INVALID_TEXT`, `INVALID_DATE`, `INVALID_TIME` (not `HH:MM` 00:00–23:59) and `COURSE_TOO_LONG`. A blank `dueTime` means `"23:59"`. Success gives `{ title, dueAt: zonedDateTimeToUtc(...).toISOString(), courseLabel }`. Past due dates are allowed.
    - A blank `courseLabel` becomes `null`.
    - `PLANNER_MESSAGES` maps each code to its text:

      | Code | Message |
      |---|---|
      | `TITLE_REQUIRED` | "Give it a name." |
      | `TITLE_TOO_LONG` | "That name is too long." |
      | `INVALID_TEXT` | "Remove hidden special characters and try again." |
      | `INVALID_DATE` | "Pick a real date." |
      | `DATE_IN_PAST` | "That date has already passed." |
      | `DATE_TOO_FAR` | "Pick a date within the next year." |
      | `INVALID_TIME` | "Pick a real time." |
      | `COURSE_TOO_LONG` | "Course names can be up to 80 characters." |
      | `NOT_FOUND` | "That item no longer exists." |
  - `service.ts`, where each call takes `(repo, userId, …, { timeZone, now })`:
    - `addTest` and `editTest` compute `today = localDateOf(now, timeZone)`.
    - `confirmTest(repo, userId, id, newDate | null, ctx)`: with a new date it validates the date, updates it, then confirms.
    - `dismissTest`, `deleteTest`.
    - `addAssignment`, `editAssignment`.
    - `setAssignmentDone(repo, userId, id, done: boolean, ctx)`.
    - `deleteAssignment`.
    - Results have the same shape as in Task 5.
  - `supabase-repo.ts`: `supabasePlannerRepo(userClient: SupabaseClient): PlannerRepo`, which throws on Supabase errors.
  - `test-fakes.ts`: `fakePlannerRepo(seed?)`, an in-memory `PlannerRepo` that enforces ownership the same way RLS does.

- [ ] **Step 1: Write the failing tests.**
  - `inputs.test.ts`:
    - With `today = "2026-12-03"`, a `testDate` of `"2026-12-03"` is OK (Review Focus 5: in Los Angeles at `2026-12-04T07:30Z`, today is still Dec 3);
    - `"2026-12-02"` → `DATE_IN_PAST`;
    - `"2027-12-04"` → `DATE_TOO_FAR` (`"2027-12-03"` is OK);
    - `"2026-02-30"` → `INVALID_DATE`.
    - An assignment with a blank time in `America/Los_Angeles` on `2026-12-10` gives a `dueAt` of `2026-12-11T07:59:00.000Z`;
    - a time of `"24:00"` → `INVALID_TIME`.
  - `service.test.ts`, using `fakePlannerRepo`:
    - `addTest` at `now=2026-12-04T07:30:00Z`, `timeZone="America/Los_Angeles"`, with `testDate "2026-12-03"` → ok;
    - the same with an invalid zone resolved to UTC → `DATE_IN_PAST` (Review Focus 2: the UTC fallback, not a crash);
    - `confirmTest` with a new date updates and confirms;
    - every operation on another student's id → `NOT_FOUND`;
    - `setAssignmentDone(true)` sets `completedAt = now`, and `false` clears it.
- [ ] **Step 2: Run** `npx vitest run src/lib/planner`. Expect FAIL.
- [ ] **Step 3: Implement** the modules above, then wire upcoming confirmed tests into the deck page's select.
- [ ] **Step 4: Run** `npx vitest run src/lib/planner && npm run typecheck && npm run build`. Expect PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(planner): test and assignment validation, service and repo"`

### Task 9: Tests & assignments page

**Files:**
- Create: `src/app/(app)/planner/page.tsx`, `src/app/(app)/planner/actions.ts`, `src/app/(app)/planner/planner-forms.tsx`, `src/app/(app)/planner/planner-forms.test.tsx`

**Interfaces:**
- Consumes: the Task 8 service, `getStudentTimeZone` and `requireStudent`.
- Produces: server actions `addTestAction`, `editTestAction`, `deleteTestAction`, `confirmTestAction` (fields `testId`, optional `testDate`), `dismissTestAction`, `addAssignmentAction`, `editAssignmentAction`, `toggleAssignmentAction` (fields `assignmentId`, `done`) and `deleteAssignmentAction`. They have the same `FormState` contract as Task 6 and revalidate both `/planner` and `/dashboard`.

- [ ] **Step 1: Write the failing test.** `planner-forms.test.tsx`:
  - The Add test form has the fields Title, Date (`type="date"`) and Course (optional), and the submit button "Add test".
  - The Add assignment form has Title, Due date, Due time (optional, `type="time"`) and Course, with the hint "No time? We'll use 11:59 PM." and the submit button "Add assignment".
  - A stubbed `DATE_IN_PAST` error renders "That date has already passed." in `role="alert"`.
- [ ] **Step 2: Run** `npx vitest run "src/app/(app)/planner"`. Expect FAIL.
- [ ] **Step 3: Implement** `/planner` with two sections:
  - **Tests:** upcoming confirmed tests, each with edit and delete.
  - **Assignments:** due in the last 30 days or later, with a done checkbox, edit and delete.
  - Dates show in the student's zone. Dismissed tests are not shown.
- [ ] **Step 4: Run** `npm run test:unit && npm run build`. Expect PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(planner): add, edit, complete and delete tests and assignments"`

### Task 10: Due-date dashboard

**Files:**
- Create: `src/lib/planner/dashboard.ts`, `src/lib/planner/dashboard.test.ts`, `src/app/(app)/dashboard/candidate-card.tsx`, `src/app/(app)/dashboard/candidate-card.test.tsx`
- Modify: `src/app/(app)/dashboard/page.tsx`, `src/app/(app)/dashboard/page.test.tsx`

**Interfaces:**
- Consumes: `PlannerRepo` (Task 8), `StudyRepo.listDecks` (Task 5), Task 1's helpers, and the Task 9 actions `confirmTestAction` and `dismissTestAction`.
- Produces:

```ts
export type DashboardModel = {
  today: string;
  candidates: PlannerTest[];                      // status candidate, testDate >= today, by date
  overdue: Assignment[];                          // not completed, local due date < today, oldest first
  days: { date: string; label: string; tests: PlannerTest[]; assignments: Assignment[] }[]; // today onward, only days with items, ascending
  reviewDecks: DeckSummary[];                     // dueCount > 0, most due first
};
export function buildDashboard(input: { tests: PlannerTest[]; assignments: Assignment[]; decks: DeckSummary[];
  timeZone: string; now: Date }): DashboardModel;
export function candidatePrompt(test: PlannerTest, today: string): string;
```

  - `days` holds confirmed tests only. Completed assignments stay listed on their own day, and are shown struck through on the page.
  - `candidatePrompt` returns `"Looks like you have a {title} {weekday} — right?"` when the test is within 6 days. On the day itself it uses "today" and the next day "tomorrow". Further out it uses "on {Mon D}", for example `"… a Bio quiz on Dec 17 — right?"`.

- [ ] **Step 1: Write the failing tests.**
  - `dashboard.test.ts`, with `now = 2026-12-04T07:30:00Z` and `timeZone = "America/Los_Angeles"`:
    - A confirmed test dated `2026-12-03` is in `days[0]`, with `label: "Today"` (Review Focus 5).
    - An assignment due `2026-12-04T05:00:00Z` (9 pm Dec 3 in LA) is on Today, not overdue.
    - An incomplete assignment from Dec 1 is in `overdue`; a completed one from Dec 1 appears nowhere.
    - Dismissed tests and past candidates appear nowhere.
    - `reviewDecks` contains only decks with `dueCount > 0`, sorted by `dueCount` descending.
    - With `timeZone = "UTC"` the same test (Dec 3) is gone, because today is Dec 4 in UTC.
  - `candidatePrompt`, with `today "2026-12-04"`:
    - "Bio quiz" on `"2026-12-10"` gives `"Looks like you have a Bio quiz Thursday — right?"`;
    - on `"2026-12-04"` it gives `"… a Bio quiz today — right?"`;
    - on `"2026-12-17"` it gives `"… a Bio quiz on Dec 17 — right?"`.
  - `candidate-card.test.tsx`:
    - It renders the prompt and the buttons Confirm, Edit date and Dismiss.
    - Edit date reveals a date input prefilled with the candidate's date, plus "Save and confirm", which submits `testId` and `testDate`.
    - Each button disables while its action is pending.
  - `page.test.tsx` (updated): with no tests, assignments or decks, the page shows "Nothing due yet. Add a test or assignment to see it here." with a link to `/planner`.
- [ ] **Step 2: Run** `npx vitest run src/lib/planner/dashboard.test.ts "src/app/(app)/dashboard"`. Expect FAIL.
- [ ] **Step 3: Implement.** The dashboard page runs `requireStudent()` and loads, in parallel:
  - the student's time zone;
  - tests from `addDays(today, -1)` with statuses `["candidate","confirmed"]` (one day of slack so the time-zone grouping never drops today's test);
  - assignments due from `now − 30 days`;
  - deck summaries.

  It then calls `buildDashboard` and renders these sections in order:
  1. Candidates ("Is this a test?"), one `CandidateCard` each.
  2. Overdue.
  3. One section per day: the day label, then tests (marked "Test"), then assignments with their local due time and a done checkbox wired to `toggleAssignmentAction`.
  4. "Cards to review", listing deck titles with their due counts and Review links.

  The page keeps the welcome line, and all data reads go inside `<Suspense>`.
- [ ] **Step 4: Run** `npm test && npm run typecheck && npm run lint && npm run build`. Expect PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(dashboard): one view of tests, assignments, candidates and due cards"`

### ✅ Milestone F review
A two-stage self-review: functional (§6.3 confirm UI and manual add, the §2 one-view goal, and Review Focus 2 and 5 end to end), then code quality. Then superpowers:finishing-a-development-branch.

---

## Notes for later plans (append to `carry-forward.md` in Task 10's commit)

- **Plan 3:** Classroom sync inserts `assignments` with `source='classroom'` and `tests` candidates with `source='detected'` through the service role. It must stop students from editing `title` and `due_at` on classroom rows (a trigger or a split update policy), or the next sync will silently overwrite their edits. It should add a `courses` table and a nullable `course_id` next to `course_label`.
- **Plan 5:** Nudges read only `tests.status = 'confirmed'`. `test_date` is a local calendar date, so "3 days before" is `addDays(test_date, -3)` in the student's zone.
- **Plan 6:** `review_logs` already stores everything the premium analytics need (rating, state before the review, stability, difficulty, scheduled days, review time).
