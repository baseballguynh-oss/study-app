# Carry-forward from Plan 1 (Foundation, Paywall & Stripe)

Work found during Plan 1 that was deliberately left for later. Each later plan's author reads its section before writing the plan. Origins: "Task N" / "Milestone X" are the Plan 1 tasks and milestone reviews; "Final review" is the whole-branch review of Plan 1. No finding was marked "parked" in Plan 1; the one item flagged as unverified is listed under Unassigned.

## Plan 2 — Decks & tests

- Dashboard server-side auth: the dashboard relied on the proxy alone (CVE-2025-29927 pattern). It now calls `getUserAccess()`; keep that check on every page that shows real data. (Task 3)
- The dashboard shows a raw error page when Supabase auth is down. (Milestone B)

## Plan 3 — Classroom

- No items assigned. Background-AI caps (spec §5.3) are already in this plan's scope.

## Plan 4 — Homework help & tutor

- CARRY: every AI handler must call `record_ai_message` after each model reply (also Plan 6). (Task 6) DONE in Plan 4 Tasks 2/5.
- CARRY: bad or missing `threadId` gives 503, not 400; validate it as a UUID or use a typed error in the help routes. (Task 6) DONE in Plan 4 Tasks 2/5.
- CARRY: server-minted, stable thread ids with an ownership check (FK `help_use_grants.thread_id` → `chat_threads`); per-session 15-message free cap counter; `recordUsage` callback in the `withAiGate` ctx; client handling for 503/401/403. (Milestone B) DONE in Plan 4 Tasks 1/2/5/9.
- `withAiGate` drops the Next route context (`{ params }`); fix before the help routes. (Milestone B) DONE in Plan 4 Task 2.
- `getThreadId` receives the live request, so the body is consumed; pass `req.clone()`. (Task 6) DONE in Plan 4 Task 2.
- `record_ai_message` accepts negative token counts; add a check. (Task 5) DONE in Plan 4 Task 1.
- `FREE_DAILY_HELP_USES` is unused; the limit 3 is hard-coded in SQL and the modal (add a drift test). (Milestone B) DONE in Plan 4 Task 1 (drift test); the modal now uses the constant in Task 10.
- Untested: 0 uses left but continuing today's thread; premium → free mid-day; a subscription row with null status. (Milestone B) DONE in Plan 4 Task 1.
- The modal's reset time has no date in the UTC fallback; `nextUtcMidnight` is duplicated. (Milestone B) DONE in Plan 4 Tasks 10/2 (modal date in Task 10, dedupe in Task 2).
- The gate test asserts the fake's `resetsAt`, not the fair-use `resetsAt`; the admin client is rebuilt per request. (Task 6) DONE in Plan 4 Task 2.
- Upgrade modal: "sending" sticks if `onAskParent` rejects; ruling 3 (in-modal parent form copy) is not really tested; untested paths (parent 409 / error / reject, Back, reset on reopen, no `resetsAt`); an invalid `resetsAt` shows "Invalid Date"; `role=status` is inserted already populated; a no-op `useMemo`. (Task 7) DONE in Plan 4 Task 10.

## Plan 5 — Nudges

- The console email sender never prints links, so the local parent flow needs `RESEND_API_KEY`; consider dev-only link printing when email work resumes. (Task 11)

## Plan 6 — Premium AI

- CARRY: every AI handler must call `record_ai_message` after each model reply (also Plan 4). (Task 6)
- No `requirePremium` helper for non-AI premium pages (e.g. the analytics dashboard). (Milestone B)

## Plan 7 — Launch prep / go-live

### Must be done before live Stripe keys

- Reclaim lost webhook claims: a claim is lost if the process dies mid-dispatch. Add `completed_at` to `stripe_events` and reclaim claims older than about 5 minutes that never completed. (Task 9, Final review)
- Race when two subscriptions for one user are processed at once (read-then-write on the stored row): use a row lock or compare-and-set, or a per-customer reconciliation. (Task 9, Final review)
- A reconciliation job for `is_premium` / `current_period_end` (`is_premium` ignores `current_period_end`; a missed webhook leaves the row stale). (Milestone B, Final review)
- `/auth/confirm` with `verifyOtp` (token hash email template) so a PKCE email confirmation opened on another device works. (Milestone A, Final review)
- Move the Stripe customer-email update from redeem time (`/pay/[token]`, before payment) into `onParentCheckoutCompleted`; clear `payer_email` when the student later pays for themselves. (Milestone C M7, Final review)
- The parent manage link opens the portal for 400 days with no check that the subscription's `payer_email` still matches the link's parent email; add the check. (Task 11, Final review)
- A "past_due → update your card" hint in the billing UI (past_due currently shows "Premium / Renews on"). (Task 10, Final review)
- Concurrent first checkouts can create two Stripe customers for one student. (Task 8, Final review)
- Capability tokens (`/pay/<token>`, `/pay/manage/<token>`) appear in the host's request logs; cover this in the privacy checklist (log retention / redaction). (Final review)
- Upgrade button in-flight guard: a double-click starts two Checkout sessions (Plan 4 client work, but required before live keys). (Task 7, Final review) DONE in Plan 4 Task 10.

### Other billing and launch minors

- A permanently failing duplicate re-fetch blocks promotion (treat Stripe "not found" as dead); FK / unique violations cause endless 500 retries; the duplicate branch trusts the stored status (cosmetic); the webhook route logs raw DB error messages (they contain UUIDs). (Task 9)
- `GET /pay/[token]` creates a Checkout session and overwrites the customer email, so a link-scanner prefetch can trigger it; consider a confirm POST (also avoids `redirect()` inside Suspense). (Task 11)
- Two simultaneous parent checkouts from one link can send two manage emails. (Task 11)
- A failed send still counts against the parent-link limit. (Task 11)
- The parent-link rate window mixes DB `now()` and the app clock. (Task 11)
- The portal `return_url` for a parent points to a student-only page. (Task 11)
- No route-level tests for `POST /api/billing/parent-link` (name from profile, malformed JSON → 400). (Task 11)
- `/pay/manage/[token]` maps a Stripe outage to "invalid link". (Milestone C M6)
- No cross-task redeem → webhook → callback → status test (partly covered); add as a Playwright happy path. (Milestone C M8)
- Canceled shows "Free" without the end date; a portal 404 is not distinguished in the toast; `/billing/success` gating is unverified. (Task 10)
- The checkout route calls `auth.getUser` twice (the email user is not checked against the userId; a signed-out race gives 503); `addDuplicate` uses `this.getSubscription`; the fake `updateCustomerEmail` is silent on an unknown customer. (Task 8)
- The auth callback uses the request host while sign-up uses `window.location.origin`; they differ on preview deployments. (Milestone A)
- A refused under-13 sign-up is not recorded. (Milestone A)

## Unassigned minors

- Flagged, unverified: `redirect()` inside Suspense on `/pay/[token]` gives a client-side redirect, not a 307. (Task 11)
- Hand-written shadcn components; regenerate with `shadcn add --overwrite` where ui.shadcn.com is reachable. (Task 1)
- `z.string().url()` is deprecated in zod 4 → `z.url()`. (Task 1)
- No tests for `parsePublicEnv` / missing required keys. (Task 1)
- A whitespace-only `RESEND_API_KEY` is accepted. (Task 1)
- `anon` has select on `profiles` (RLS is the only barrier); `handle_new_user` execute not revoked from API roles; `t_*` test databases are never dropped on a persistent `TEST_DATABASE_URL`; fixed port 54329 leaves a stale cluster after SIGKILL; `withDb` duplicated in global-setup / helpers; no with-check test (changing `id`). (Task 2)
- A no-op rollback in the profiles test loop; test lists in the brief still say the `supabase/migrations/` path. (Task 2)
- The proxy swallows profile-read errors silently; the proxy matcher includes `/api/stripe/webhook`; no tests for the proxy or the onboarding server action wrapper (the onboarding write itself is now tested). (Task 3)
- Time zone switching lets a free user front-load about 2 days of credits (documented). (Milestone A)
- The proxy runs a profile query on every `/api` request. (Milestone A)
- `Intl` accepts offset / case-variant zones (`"+01:00"`, `"america/new_york"`), stored as-is; the DB check falls back to UTC; JS vs DB name length (UTF-16 vs code points) and the control-character sets differ slightly. (Milestone A)
- `getCurrentUserId` still maps an auth outage to null (used only by the onboarding action). (Milestone B)
- Subscriptions RLS isolation untested (only the own row is inserted); no insert / delete / anon denial tests on subscriptions. (Task 4)
- Concurrency tests rely on timing, not forced lock queueing; `connectSameDb` uses pg Client internals and drops the password; `pg_timezone_names` scanned per call (validate on write or cache); `Etc/GMT±N` and `posix/` zones accepted (the comment overstates). (Task 5)
- The `is_premium` mirror test covers 5 of 11 statuses. (Milestone B)

## Carried within Plan 1 (done, for the record)

- CARRY TO TASK 3: onboarding writes `onboarded_at` / `age_confirmed_at` with the admin client only (column-level update grant). Done in Task 3.
- CARRY TO TASK 3: `cacheComponents` is on; request-time reads sit under Suspense. Done in Task 3.
- CARRY TO TASKS 6, 8, 10, 11: shared `getUserAccess()` / `accessDeniedResponse()`. Done.
- CARRY (Tasks 8, 10, 11): billing routes map a thrown `getUserAccess` to 503 `BILLING_UNAVAILABLE`. Done.
- CARRY TO TASK 9: never overwrite a stored premium subscription with a different id (duplicate / late-event / promotion rule). Done in Task 9.
- CARRY TO TASK 9: atomic event claim (insert … on conflict do nothing; release on failure). Done in Task 9.
- CARRY TO TASK 9: atomic duplicate add/remove (SQL functions). Done in Task 9.
- CARRY TO TASK 11: parent callback resolves the user via `client_reference_id`, with a no-user test. Done in Task 11.

## From Plan 2 (decks & tests)

- **Plan 3 (done):** Classroom sync inserts `assignments` with `source='classroom'` and `tests` candidates with `source='detected'` through the service role. It must stop students from editing `title` and `due_at` on classroom rows (a trigger or a split update policy), or the next sync will silently overwrite their edits. It should add a `courses` table and a nullable `course_id` next to `course_label`. Done in Plan 3: the `assignments_guard_synced` trigger, the `courses` table and nullable `course_id` (Task 2); `editAssignment` returns `READ_ONLY` (Task 3); the planner offers no edit form on Classroom rows (Task 12).
- **Plan 3 (done):** Every incomplete assignment now stays visible forever, in Overdue and on /planner. Plan 3 must sync Classroom submission state into `completed_at`, or scope Overdue, so old Classroom coursework does not flood Overdue. Done in Plan 3: sync imports only coursework due within the last 14 days and marks `TURNED_IN` / `RETURNED` submissions completed (Task 7).
- **Plan 3 (done):** Students can delete confirmed detected tests and Classroom assignments. Sync upserts by Classroom ID, so a deleted row comes back on the next sync. Plan 3 needs a tombstone or hidden flag, or delete should become hide for synced rows. Done in Plan 3: delete policies allow only manual rows (Task 2); `removeAssignment` hides and `removeTest` dismisses synced rows (Task 3); the planner shows Hide and Dismiss for them (Task 12).
- **Plan 5:** Nudges read only `tests.status = 'confirmed'`. `test_date` is a local calendar date, so "3 days before" is `addDays(test_date, -3)` in the student's zone.
- **Plan 6:** `review_logs` already stores everything the premium analytics need (rating, state before the review, stability, difficulty, scheduled days, review time).

## Plan 2 unassigned minors

Found in the Plan 2 reviews and deliberately left. Fix the first group before AI card generation.

### Before AI card generation

- `listCards` (and `listDecks`, `listTests`, `listAssignments`) are silently truncated by PostgREST's 1000-row cap. The per-card `cards(due)` embed in `listDecks` / `getDeck` also sends one timestamp per card; move counts to a view or RPC. Fix both before AI generation can create hundreds of cards.
- The `.or()` filter in `listAssignments` (`due_at.gte."<ts>",completed_at.is.null`) has never run against real PostgREST; add it to an e2e smoke test.
- The a11y and mobile pass: focus management in the review session (no focus move on reveal or advance), and the small checkbox hit target.

### Stay deferred

- `zonedDateTimeToUtc` does not range-check its input (its only caller validates first); it has no comment on the +/-24h sampling and lacks edge tests.
- `(app)/error.tsx` does not log on the client (the server has the digest).
- `set_updated_at` execute is not revoked from anon/authenticated (trigger-only, not security definer).
- The planner DB test has overlapping assertions.
- `record_review`'s `search_path` omits `pg_temp` (service-role only).
- The lock test can leave an unawaited rejection when it is failing.
- The `listDecks` / `getDeck` nested `cards(due)` select sends one timestamp per card (move to a count view or RPC before AI generation).
- No tests show students being denied update or delete on `review_logs` (the grant is select-only).
- The `ownsTest` pre-check duplicates RLS (one extra round-trip).
- A module-level mutable clock in `study/service.test.ts`.
- No confirm-true test for `DeleteDeckForm`; a stale per-row delete error; no page-level `notFound` tests.
- Review session: no focus management on reveal or advance.
- A retry after a lost response shows the "another tab" toast.
- The A-branch of the Space guard is unreachable; "Check for more cards" is not disabled while refreshing.
- `requireStudent` redirects without `?next=` (the proxy handles it first).
- The `check()` code test was not seen failing first (process note).
- A row stays stale after a delete in another tab (planner and decks).
- The DST fall-back second-hour prefill resolves to the earlier instant.
- Small checkbox hit target.
- No dashboard page test for a rejected `requireStudent`; `findAsync` relies on the AsyncFunction name.
- `candidatePrompt` "an" uses the first letter, not the sound ("an Unit test").
- A candidate edit date with `min=today` blocks Save for a candidate dated yesterday (only reachable when a page is left open past midnight).
- `src/lib/billing/supabase-repo.ts` keeps its own `check()` (no Postgres code on the error); fold it into `src/lib/supabase/errors.ts` when billing is next touched.

## From Plan 4 (left for later; triaged as acceptable by the final review)

- Whitespace-only model text: the server forwards blank text lines, and the client treats them as a saved partial. Use `streamed.trim()` on both sides.
- `ReadableStream` has no `cancel()`. It relies on `req.signal` for client disconnects.
- The 3-files-per-thread cap is read-then-insert. A concurrent upload could exceed it.
- Uploads have no per-user cap, and "New tutor chat" creates a thread on every click. Storage objects are not removed when threads cascade-delete; account deletion must remove `${userId}/`.
- Premium requests aborted before any text don't count toward the 200-message fair-use cap.
- Classroom material titles go into the prompt outside the `<assignment>` data tags.
- `pendingFiles` is lost on reload, so an empty send stays disabled until the student types.
- `aria-live` on the whole message list churns while a reply streams. Consider `aria-busy`.
- Answer-mode `max_tokens` is 4000, chosen without a timed live call. Time a long answer once real keys exist.
- Test tidy-ups:
  - the `replayingClient` copy in two db tests (extract it to `test/db/`);
  - formatting churn in the paywall files;
  - weak or duplicate assertions noted in reviews.
