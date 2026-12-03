# Study App — Design

Status: awaiting owner approval · 2026-12-03
Working name: **Study App** (placeholder — final name is open)

Legend: **[owner]** = decided by the product owner in conversation. **[call]** = builder/designer's call, open to correction.

---

## 1. Intent and why

A study web app for **high schoolers** that pulls every upcoming assignment and test out of **Google Classroom** into one place, then nudges the student to study starting three days before each test and helps them do it — with AI study guides built from their own notes, flashcards, quizzes, and an AI tutor.

It is the owner's personal learning project, but every decision is made **as if it will be published** to real students: real auth, real payments, real privacy obligations, real Google verification.

**What success looks like:** a student connects Classroom once, sees tests they'd otherwise have forgotten, gets a nudge three days out, and walks into the test having studied. Paid students get a study guide built from their actual notes.

## 2. Goals, non-goals, anti-goals

**Goals**
- One view of every due date and test across all of a student's Classroom courses, including tests only mentioned in announcements. **[owner]**
- Study nudges starting 3 days before each test. **[owner]**
- Free tier useful on its own; premium for the AI-heavy features. **[owner]**
- Server-side paywall that cannot be bypassed from the browser. **[owner]**
- Strict test-first development for paywall gating and Stripe webhook logic. **[owner]**

**Non-goals (v1)**
- Teacher or parent accounts, school/district admin dashboards.
- Writing anything back to Classroom (no submissions, no edits).
- Automatic reading of Drive attachments (see §6.4).
- Native mobile apps; browser push notifications (email + in-app only).
- Other LMSs (Canvas, Schoology).

**Anti-goals (a failure even if it "works")**
- A student is notified about a test that doesn't exist (false alarm from a misread announcement). Hence: notifications only for **confirmed** tests.
- A paying student loses access because of a webhook race or a card retry.
- A free user gets unlimited AI by calling the API directly.
- Student data used for ads, profiling, or anything beyond running the app.

## 3. Constraints

- **Market: US only for v1 [owner].** USD pricing, US privacy pages, 13+ age gate. EU/UK would need parental-consent flows and are out of scope.
- **Money: Stripe test mode on Vercel's free (Hobby) plan [owner].** No real charges until a later go-live; a written go-live checklist (Vercel Pro, Stripe live keys + webhook endpoint, Google verification, legal pages) is part of milestone 10.
- **Stack is fixed [owner]:** Next.js (App Router) + Tailwind + shadcn/ui; Supabase (Postgres, Auth with email + Google OAuth); Stripe (Checkout + webhooks); Anthropic Claude API.
- **Google verification:** Classroom scopes are *sensitive*. Publishing requires Google OAuth app verification (privacy policy, homepage, demo video). Until verified, the app runs in "testing" mode (≤100 named test users) — fine for development.
- **School admin blocks:** many Workspace for Education domains block unapproved third-party apps. The app must work fully without Classroom (manual entry). **[call]**
- **Minors:** users are mostly 13–18. Sign-up requires confirming age 13+; under-13 is refused (avoids COPPA consent flows). **[call]** No ads, no selling data, account + data deletion available, privacy policy discloses that notes/homework text are sent to Anthropic for processing. **[call]**
- **Payer is often a parent:** no parent accounts in v1; instead a "send to a parent" link (§7.4). **[call, not objected to]**
- **Vercel Hobby cron runs once/day only** — one reason scheduling lives in Supabase (§4).

## 4. Approaches considered (for background work)

The scheduled work: Classroom sync several times a day, AI parsing of new announcements/assignments for tests, the daily nudge run, premium study-guide generation.

| | Approach | Trade-off |
|---|---|---|
| **1 ✅** | **Next.js holds all logic; Supabase `pg_cron` + `pg_net` call protected Next.js route handlers on a schedule** | One TypeScript codebase, one test suite, no extra vendor. Per-request time limits → jobs process users in small batches. |
| 2 | Supabase Edge Functions (Deno) run background jobs | Close to the DB, but splits code across Node and Deno with two test setups and awkward sharing of Classroom/Claude code. |
| 3 | Durable job service (Inngest / Trigger.dev) | Retries, step workflows, observability; another vendor and more concepts. Natural upgrade path later. |

**Picked: 1 [owner].** Logic is written as plain functions so moving to 3 later is a rewiring, not a rewrite.

Job endpoints live under `/api/jobs/*`, require a shared secret header (`CRON_SECRET`), and are idempotent (safe to run twice).

## 5. Tiers and paywall

### 5.1 What each tier gets

| Feature | Free | Premium ($9.99/mo) |
|---|---|---|
| Classroom connect + sync, due-date view | ✅ **[call: sync is the hook, stays free]** | ✅ |
| Test detection + confirm / manual add | ✅ | ✅ |
| Nudges 3/2/1 days before tests (email + in-app) | ✅ | ✅ |
| Day-by-day study plan for each test (template, no AI) | ✅ **[owner]** | ✅ |
| AI study guide generated from notes for a test | ❌ | ✅ **[owner]** |
| Decks + manual flashcards, review sessions | ✅ **[owner]** | ✅ |
| Homework help: "Guide me" / "Answer it" | **3 uses/day** **[owner]** | Unlimited (fair-use cap) |
| Socratic tutor chat (general, not tied to an assignment) | counts toward the same 3/day **[call]** | Unlimited |
| Generate flashcards / quizzes from pasted notes or PDF | ❌ **[owner]** | ✅ |
| Spaced-repetition analytics dashboard | ❌ **[owner]** | ✅ |

Spaced-repetition *scheduling* (which cards are due) runs for everyone; only the analytics dashboard is premium. **[call]**

### 5.2 Entitlement rule **[call]**

`is_premium(user)` is true when the user's subscription status is `active` or `trialing`, **or** `past_due` (Stripe is still retrying the card — don't punish a failed retry mid-week). It is false for `incomplete`, `incomplete_expired`, `unpaid`, `canceled`, `paused`, or no subscription. This deliberately replaces the original `!== 'active'` check.

### 5.3 Free daily uses

- A **use** = starting one help session (Guide me, Answer it, or a new tutor chat). Messages inside that session do not cost more uses. **[owner: "one message to start, not 3"]**
- Free Guide-me / tutor sessions are capped at ~15 student messages each. **[call]**
- Re-opening the same assignment's thread later the same day is free; on a new day, continuing it costs a use. **[call]**
- Counter resets at **midnight in the student's own time zone** (stored on the profile, captured from the browser). **[call]**
- Premium "unlimited" has a silent fair-use ceiling (e.g. 200 AI messages/day) to cap cost/abuse. **[call]**
- Background AI (announcement parsing, etc.) never consumes uses, but is bounded: only new or changed items are parsed, with a per-user daily parse cap and a global daily AI spend limit that pauses background parsing (never paid features) when hit. **[call]**
- After a downgrade, everything already generated (decks, quizzes, study guides) stays readable and usable; only generating new content is blocked. **[call]**

### 5.4 Enforcement **[call]**

- Next.js middleware only refreshes the Supabase session and redirects signed-out users. **It does no credit accounting.**
- Every AI route handler calls one server-side gate *before* calling Claude:
  - `premiumOnly` features → `is_premium` else **402**.
  - Metered features → Postgres function `consume_help_use(user_id, session_id)` executed atomically (row lock / single `UPDATE … RETURNING`) — premium passes, free decrements if remaining > 0, else **402**. Concurrent requests can never exceed 3.
- 402 body: `{ code: "UPGRADE_REQUIRED", reason: "DAILY_LIMIT" | "PREMIUM_FEATURE", resetsAt? }`. The client shows the **upgrade modal** with a Checkout button and "send to a parent" option.
- Usage/subscription tables are writable only by the service role (RLS blocks client writes).

## 6. Core flows

### 6.1 Sign-up and onboarding
1. Sign up with email or Google (Supabase Auth). Confirm age 13+. Time zone captured.
2. Prompt: **Connect Google Classroom** (skippable). This is a **separate OAuth consent** from login **[call]** — login stays minimal; the Classroom grant requests offline access so a refresh token can be stored for background sync. Works even if the student logged in with email.
3. If skipped or blocked by the school: the app works with manual tests/assignments.

### 6.2 Classroom sync
- Scopes (read-only): `classroom.courses.readonly`, `classroom.coursework.me.readonly`, `classroom.announcements.readonly`. No Drive. **[owner wants announcements read; call on exact scopes]**
- Pulls active courses, coursework (title, description, due date, link, materials metadata), announcements (text, created time).
- Runs every ~4 hours via `pg_cron`, plus on app open if last sync > 30 min ago. **[call]**
- Refresh tokens stored encrypted at rest (app-level AES-GCM key in env, or Supabase Vault). **[call]** Revoked/expired grants mark the connection "needs reconnect" and stop syncing.
- Items are upserted by Classroom ID; a content hash prevents re-parsing unchanged items.

### 6.3 Test detection **[owner: read whole classroom incl. announcements; manual fallback]**
- Each new/changed announcement and coursework item is sent to a cheap, fast Claude model with its **posting date and course name**, returning structured output: `{ is_test, title, date, confidence }` (handles "test next Friday").
- Coursework with a due date is always shown as an assignment; an item is additionally a **test candidate** if the parser says so.
- Candidates show as **"Looks like you have a Bio quiz Thursday — right?"** → Confirm / Edit date / Dismiss. **[call]**
- Only **confirmed** tests (detected-and-confirmed or manually added) trigger nudges and plans.
- Manual add: course (or free text), title, date.

### 6.4 Homework help **[owner]**
```
┌ Bio Worksheet 4.2 ─────────── due Thu ┐
│ Need help with this?                   │
│   [ Guide me ]      [ Answer it ]      │
└────────────────────────────────────────┘
        ↓ either button
 Opens the student's personal chat thread for this
 assignment, pre-loaded with the assignment details
```
- **Answer it:** one complete AI answer with work shown, no back-and-forth required. Costs 1 use (free). **[owner]**
- **Guide me:** Socratic session — the tutor asks questions and gives hints rather than answers. Costs 1 use to start. **[owner]**
- One thread per assignment, kept in the student's history.
- **If the assignment content isn't available** (Classroom gives only title + description; attachments live in Drive, which v1 doesn't read): the chat asks the student to **upload the file** (PDF/image — phone photo works) **or paste the text** before answering. **[owner]** Asking for the file does not consume the use; the use is consumed when the AI produces the first real help response. **[call]**

### 6.5 Nudges and study plans **[owner: start 3 days before each test]**
- An hourly job finds users whose local time is ~7:00 am **[call]** and who have confirmed tests 3, 2, or 1 day(s) away; sends one digest per user per day (email + in-app bell). Idempotent via a `notifications_sent(user, test, day_offset)` unique key.
- **Free:** day-by-day plan from a template, no AI **[call on content]**:
  - Day −3: gather/review notes for the test (prompt to attach notes)
  - Day −2: drill flashcards for the related deck (prompt to create one)
  - Day −1: self-quiz + rest
- **Premium:** an AI study guide built from the notes the student attached to that test (paste text or upload PDF). Generated as soon as notes are attached so it's ready on day −3; regenerated if notes change. If no notes are attached by day −3, the nudge asks for them. **[call]**
- Users can turn email off (in-app stays). **[call]**

### 6.6 Decks, flashcards, quizzes, spaced repetition
- Decks and cards CRUD (free). A deck can optionally link to a test.
- Review sessions use the **FSRS** algorithm (via the `ts-fsrs` library) **[call]**; review logs are stored for analytics.
- Premium: generate cards and multiple-choice/short-answer quizzes from pasted notes or uploaded PDF (Claude accepts PDFs and images directly). Generated cards land as a draft the student can edit before saving.
- Premium analytics: retention rate, cards due forecast, per-deck mastery, review streak, weakest cards.

## 7. Payments (Stripe)

### 7.1 Products
One product, one monthly price ($9.99 USD). Stripe Customer Portal for cancel/update card.

No free trial in v1. The `trialing` status is still treated as premium so a trial can be added later without touching the gate. **[call]**

### 7.2 Checkout
- Server creates a Checkout Session (`mode=subscription`) with `client_reference_id = user_id` and `metadata.user_id`; reuses the user's Stripe customer if one exists.
- Success page shows "activating…" until the webhook flips status (does not trust the redirect).

### 7.3 Webhooks — test-first **[owner]**
Handled events: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`.

Rules **[call]**:
- Verify the signature on the raw body; reject otherwise (400).
- **Idempotent:** record `event.id` in `stripe_events`; a repeat is acknowledged with 200 and ignored.
- **Order-safe:** don't trust event payload order. On any subscription-affecting event, re-fetch the subscription from Stripe and write its current state (status, price, `current_period_end`, `cancel_at_period_end`).
- Map Stripe customer ↔ user via stored `stripe_customer_id` (set at checkout); unknown customers are logged and acknowledged.
- Return 2xx quickly; failures inside return 5xx so Stripe retries.

### 7.4 "Send to a parent"
Upgrade modal offers "Ask a parent to pay": enter an email → we send a link to `/pay/<token>` (single-use token, 7-day expiry). That page creates a fresh Checkout Session for the student's account when opened (Checkout Sessions themselves expire in 24h). The parent pays without an account; the subscription belongs to the student's user. **[call]**
- The parent's email becomes the Stripe customer's billing email, so receipts and failed-payment emails go to whoever pays. **[call]**
- The parent's payment-confirmation email includes a link to manage the subscription (a fresh Customer Portal session opened through a token, like `/pay`). The student can also cancel from their own settings, but must confirm through a warning that a parent pays for it. **[call]**
- If the student is already premium when a parent link is opened, the page says so and does not start a second subscription. **[call]**

## 8. AI usage **[call]**
- Model IDs in env vars. Defaults: a Haiku-class model for announcement parsing; a Sonnet-class model for tutor, answers, study guides, generation.
- Structured outputs (tool use / JSON schema) for parsing, cards, quizzes.
- Streaming responses in chat.
- System prompts: tutor mode is Socratic; answer mode answers fully; both refuse non-school harmful content per standard safety and keep an age-appropriate tone.
- Log token usage per user per day (`ai_usage`) for cost monitoring and the fair-use cap.

## 9. Data model (sketch) **[call — builder may refine]**

- `profiles` (id → auth.users, display_name, timezone, birth-year-confirmed flag, email_opt_in)
- `google_connections` (user_id, encrypted_refresh_token, scopes, status, last_synced_at)
- `courses` (id, user_id, classroom_id, name)
- `classroom_items` (id, user_id, course_id, classroom_id, kind: coursework|announcement, title, body, due_at, posted_at, link, content_hash)
- `tests` (id, user_id, course_id?, source_item_id?, title, test_date, status: candidate|confirmed|dismissed, source: detected|manual, confidence)
- `assignments` view/table for coursework with due dates
- `notes` (id, user_id, test_id?, kind: text|pdf|image, text, storage_path)
- `study_guides` (id, test_id, content, model, generated_at, notes_hash)
- `chat_threads` (id, user_id, assignment_id?, mode: guide|answer|tutor, created_at) · `chat_messages` (thread_id, role, content, created_at)
- `decks` (id, user_id, test_id?, title) · `cards` (id, deck_id, front, back, fsrs state fields) · `review_logs`
- `quizzes` · `quiz_questions` · `quiz_attempts`
- `subscriptions` (user_id, stripe_customer_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end, updated_at)
- `stripe_events` (event_id PK, type, processed_at)
- `daily_usage` (user_id, local_date, uses_consumed) — PK (user_id, local_date)
- `ai_usage` (user_id, date, input_tokens, output_tokens, messages)
- `notifications` (in-app) · `notifications_sent` (user_id, test_id, day_offset) unique
- `parent_pay_tokens` (token_hash, user_id, email, expires_at, used_at)

RLS on everything user-owned: users read/write only their own rows; `subscriptions`, `daily_usage`, `stripe_events`, `ai_usage` writable only by the service role.

## 10. Testing strategy **[owner: strict TDD for gating + webhooks]**
- **Vitest** for unit + integration. Tests written **before** implementation for: entitlement rule, credit consumption (incl. concurrency and time-zone day boundaries), 402 responses from every AI route, webhook signature/idempotency/ordering/status mapping, parent-pay tokens.
- Webhook tests build signed payloads with Stripe's test-header helper; Stripe API calls are stubbed at a thin client boundary.
- DB-level functions (`consume_help_use`, `is_premium`, RLS) tested against a real Postgres (local Supabase when Docker is available; otherwise a plain Postgres instance with the migrations applied).
- Claude and Google APIs behind interfaces with fakes in tests.
- A few Playwright end-to-end flows for the happy paths (sign-up, hit limit → modal, manual test → nudge appears).
- After each milestone: two-stage self-review — (1) functional: does it meet this spec, tests green; (2) code quality.

## 11. Milestones (order proposal) **[call]**
1. Scaffold, auth (email + Google), profiles, RLS, CI test harness.
2. **Paywall core (TDD):** subscriptions table, entitlement, `consume_help_use`, gate helper, 402 + upgrade modal.
3. **Stripe (TDD):** Checkout, webhooks, portal, parent-pay link.
4. Decks, manual cards, FSRS reviews.
5. Tests: manual add, confirmation UI, due-date dashboard.
6. Classroom connect + sync + AI test detection.
7. Homework help threads (Guide me / Answer it, upload/paste fallback) + tutor chat.
8. Nudges (cron, email, in-app) + free day-by-day plans.
9. Premium: study guides from notes, card/quiz generation, analytics.
10. Privacy/legal pages, account deletion, Google verification prep.

## 12. Left to the builder
- Visual design within shadcn/ui; page layout and navigation.
- Email provider choice (default suggestion: Resend).
- Exact prompts, template wording for day-by-day plans.
- Hosting specifics (Vercel assumed), env/secrets layout, logging.
- Exact FSRS parameters and analytics chart choices.

## 13. Practical note for this environment
Building happens in a cloud container without the owner's Supabase, Stripe, Google, or Anthropic credentials. Everything is built and tested against fakes/local services; connecting real accounts (and Google verification) is done by the owner with setup instructions provided.
