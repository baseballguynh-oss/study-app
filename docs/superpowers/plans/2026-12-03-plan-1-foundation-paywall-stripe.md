# Plan 1 — Foundation, Paywall & Stripe Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A deployable Next.js app where students sign up (email or Google), finish onboarding, and hit a server-enforced paywall (3 free help uses/day, premium-only features, fair-use cap) that upgrades through Stripe Checkout — including the "ask a parent to pay" link — with subscription state kept correct by verified, idempotent webhooks.

**Architecture:** Next.js App Router holds all logic. Business rules live in plain TypeScript modules that take their dependencies (`PaywallRepo`, `BillingRepo`, `BillingGateway`, `EmailSender`) as arguments, so they are unit-tested with fakes; route handlers are thin adapters. Rules that must be atomic (credit consumption, entitlement) are Postgres functions in Supabase migrations, tested against a real throwaway Postgres 16 with a small shim of Supabase's `auth` schema.

**Tech Stack:** Next.js 16 (App Router, `src/`), React 19, TypeScript, Tailwind 4, shadcn/ui, Supabase (`@supabase/supabase-js` 2.x, `@supabase/ssr` 0.12.x), Stripe Node SDK 23.x (test mode), Resend (email), Zod 4, Vitest 5 (+ Testing Library, jsdom), `pg` 8.x for DB tests.

**Spec:** `docs/superpowers/specs/2026-12-03-study-app-design.md` (approved 2026-12-03). This plan implements spec §3 (constraints that touch auth/billing), §5 (tiers & paywall), §6.1 steps 1 and 3 (sign-up, onboarding), §7 (payments), and the §9 tables they need. Later plans (listed at the end) cover the rest.

## Global Constraints

- US only; prices in USD; one product at **$9.99/month**. (spec §3, §7.1)
- Stripe runs in **test mode** only; no live keys anywhere in this plan. Hosting target: Vercel Hobby. (spec §3)
- Sign-up requires confirming age **13+**; under-13 is refused. Time zone is captured at onboarding. (spec §3, §6.1)
- Premium statuses are exactly `active`, `trialing`, `past_due`. Everything else (incl. no subscription) is free. (spec §5.2)
- Free tier: **3 help uses per day**, resetting at **midnight in the student's own time zone**; a use is charged when a help thread is first used on a given local day; further use of the same thread that local day is free. (spec §5.3)
- Premium fair-use ceiling: **200 AI messages/day** (silent; returns 429, not the upgrade modal). (spec §5.3)
- Next.js middleware/proxy only refreshes the session and redirects; it does **no** credit accounting. (spec §5.4)
- 402 body shape: `{ code: "UPGRADE_REQUIRED", reason: "DAILY_LIMIT" | "PREMIUM_FEATURE", resetsAt?: string }`. (spec §5.4)
- `subscriptions`, `daily_usage`, `help_use_grants`, `stripe_events`, `ai_usage`, `parent_links` are writable only by the service role. (spec §5.4, §9)
- No free trial in v1, but `trialing` stays premium. (spec §7)
- Webhooks: signature-verified on the raw body; idempotent by `event.id`; order-safe by re-fetching the subscription from Stripe. (spec §7.3)
- Parent pay link: token valid **7 days**; already-premium students cannot be charged twice; parent email becomes the Stripe customer's billing email. (spec §7.4)
- Every TDD task: failing test first, watch it fail, then implement. Tests for gating and webhooks are written before any implementation code. (owner)

## Review Focus

1. **Student (or parent) completes Checkout twice** (double-click, two tabs, parent + student at once) → the second subscription must not silently replace the first; it is recorded and flagged `duplicate` for a manual refund, and the student stays premium. Test in Task 9.
2. **`customer.subscription.*` arrives before `checkout.session.completed`** (Stripe does not guarantee order) → the user is resolved from `subscription.metadata.user_id`, so the student still becomes premium. Test in Task 9.
3. **Profile has no or an invalid time zone** (onboarding skipped by a bug, or a time zone removed from the IANA database) → credits fall back to UTC days instead of erroring. Test in Task 5.
4. **"Ask a parent" used to spam arbitrary inboxes** → max 3 parent pay links per student in any rolling 24 hours; the 4th returns 429. Test in Task 11.
5. **Webhook delayed or never arrives after a successful Checkout** → the success page polls for up to 30 s, then shows "Payment received — activation is taking longer than usual, refresh in a minute" instead of spinning forever. Test in Task 10.

---

## File Structure

```
study-app/
  supabase/
    migrations/
      20261203000001_profiles.sql            # profiles + RLS + new-user trigger
      20261203000002_billing.sql             # subscriptions, stripe_events, is_premium()
      20261203000003_usage.sql               # daily_usage, help_use_grants, ai_usage, consume_help_use(), record_ai_message()
      20261203000004_parent_links.sql        # parent_links
  test/
    db/
      supabase-shim.sql                      # roles anon/authenticated/service_role, auth schema, auth.uid()
      global-setup.ts                        # start throwaway PG16 cluster, build template DB from shim + migrations
      helpers.ts                             # freshDb(), asUser(), insertUser()
  src/
    proxy.ts                                 # Next 16 "proxy" (formerly middleware): session refresh + redirects
    lib/
      env.ts                                 # zod-validated env access
      supabase/{server,browser,admin}.ts
      auth/routes.ts                         # redirect decisions (pure)
      profile/onboarding.ts                  # validateOnboarding (pure) + saveOnboarding action
      paywall/
        features.ts                          # AiFeature, FEATURE_ACCESS, FAIR_USE_DAILY_MESSAGES
        types.ts                             # GateResult, UpgradeRequiredBody, PaywallRepo
        gate.ts                              # gateAi()
        with-ai-gate.ts                      # route-handler wrapper
        supabase-repo.ts                     # PaywallRepo over supabase rpc
        client.tsx                           # PaywallProvider, usePaywallFetch
      billing/
        entitlement.ts                       # PREMIUM_STATUSES, isPremiumStatus
        types.ts                             # SubscriptionSnapshot, BillingRepo, BillingGateway
        stripe-gateway.ts                    # BillingGateway over Stripe SDK
        supabase-repo.ts                     # BillingRepo over supabase
        checkout.ts                          # startCheckout()
        webhook.ts                           # handleStripeWebhook()
        portal.ts                            # openPortal()
        parent-links.ts                      # create/redeem parent pay + manage links
      email/sender.ts                        # EmailSender, resendSender, consoleSender
    components/paywall/upgrade-modal.tsx
    app/
      (auth)/login/page.tsx, auth/callback/route.ts
      onboarding/page.tsx
      dashboard/page.tsx                     # placeholder home
      billing/success/page.tsx, settings/billing/page.tsx
      pay/[token]/page.tsx, pay/manage/[token]/route.ts
      api/billing/{checkout,portal,status,parent-link}/route.ts
      api/stripe/webhook/route.ts
  README.md                                  # setup + env vars (grows per task)
```

Tests sit beside the code as `*.test.ts(x)`; database tests are `*.db.test.ts` (run by the `db` Vitest project).

---

## Milestone A — Foundation

### Task 1: Scaffold app, tooling, and test runner

**Files:**
- Create: Next.js app at repo root (`/home/user/study-app`), `vitest.config.ts`, `src/lib/env.ts`, `src/lib/env.test.ts`, `README.md`, `.env.example`
- Modify: `package.json` scripts

**Interfaces:**
- Produces: `env` (server) and `publicEnv` (client) objects from `src/lib/env.ts`; npm scripts `test`, `test:unit`, `test:db`, `typecheck`, `lint`.

- [ ] **Step 1: Scaffold.** The repo already contains `docs/` and `.git`, so scaffold in a temp dir and move in:
  `npx create-next-app@16 /tmp/scaffold --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm --yes`, then copy everything except `.git` into the repo. Run `npx shadcn@latest init -d` and add `button dialog input label card sonner` components.
- [ ] **Step 2: Install test + runtime deps.** `npm i @supabase/supabase-js @supabase/ssr stripe zod resend` and `npm i -D vitest @vitejs/plugin-react jsdom @testing-library/react @testing-library/user-event @testing-library/jest-dom pg @types/pg`.
- [ ] **Step 3: Vitest config** with two projects: `unit` (environment `jsdom`, include `src/**/*.test.{ts,tsx}`, exclude `*.db.test.ts`) and `db` (environment `node`, include `src/**/*.db.test.ts` and `supabase/**/*.db.test.ts`, `globalSetup: test/db/global-setup.ts`, `pool: 'forks'`). Scripts: `test:unit` = `vitest run --project unit`, `test:db` = `vitest run --project db`, `test` = both, `typecheck` = `tsc --noEmit`.
- [ ] **Step 4: Write the failing test** `src/lib/env.test.ts`:

```ts
import { parseServerEnv } from "./env";
const valid = {
  NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_ROLE_KEY: "service",
  STRIPE_SECRET_KEY: "sk_test_123",
  STRIPE_WEBHOOK_SECRET: "whsec_123",
  STRIPE_PRICE_ID: "price_123",
  APP_URL: "http://localhost:3000",
  EMAIL_FROM: "Study App <hello@example.com>",
};
test("accepts a complete test-mode env", () => {
  expect(parseServerEnv(valid).STRIPE_PRICE_ID).toBe("price_123");
});
test("rejects live Stripe keys", () => {
  expect(() => parseServerEnv({ ...valid, STRIPE_SECRET_KEY: "sk_live_123" })).toThrow(/test mode/);
});
test("RESEND_API_KEY is optional (console email in dev)", () => {
  expect(parseServerEnv(valid).RESEND_API_KEY).toBeUndefined();
});
```

- [ ] **Step 5: Run** `npx vitest run src/lib/env.test.ts` → FAIL (module not found).
- [ ] **Step 6: Implement** `parseServerEnv(raw: Record<string, string | undefined>): ServerEnv` with Zod (`STRIPE_SECRET_KEY` must start with `sk_test_` — message contains "test mode"), and export lazily-evaluated `env` (server) and `publicEnv` (`NEXT_PUBLIC_*` only). Write `.env.example` with every key above and a README "Setup" section listing them.
- [ ] **Step 7: Run** `npm run test:unit && npm run typecheck && npm run lint` → all pass.
- [ ] **Step 8: Commit** `git add -A && git commit -m "chore: scaffold Next.js app with Vitest and env validation"`

### Task 2: Database test harness + profiles migration

**Files:**
- Create: `test/db/supabase-shim.sql`, `test/db/global-setup.ts`, `test/db/helpers.ts`, `supabase/migrations/20261203000001_profiles.sql`, `supabase/migrations/profiles.db.test.ts`

**Interfaces:**
- Produces (test helpers, used by every later DB test):
  - `freshDb(): Promise<pg.Client>` — new database cloned from the migrated template, connected as superuser.
  - `insertUser(db, opts?: { email?: string; timezone?: string | null }): Promise<string>` — inserts into `auth.users` (trigger creates the profile), optionally sets `profiles.timezone`; returns the user id.
  - `asUser(db, userId: string | null): Promise<void>` — `set role authenticated` (or `anon` for null) and sets `request.jwt.claims` to `{"sub": userId, "role": "authenticated"}`; `asService(db)` sets role `service_role`; `resetRole(db)`.
- Produces (schema): `public.profiles(id uuid pk references auth.users on delete cascade, display_name text, timezone text, age_confirmed_at timestamptz, onboarded_at timestamptz, email_opt_in boolean not null default true, created_at timestamptz not null default now())`.

- [ ] **Step 1: Shim.** `supabase-shim.sql` creates roles `anon`, `authenticated`, `service_role` (`service_role` with `bypassrls`), schema `auth` with `auth.users(id uuid primary key default gen_random_uuid(), email text, created_at timestamptz default now())`, and `auth.uid()` returning `nullif(current_setting('request.jwt.claims', true)::json->>'sub','')::uuid`. Grant usage on `public`/`auth` to the three roles. Comment at top: "Mirrors the parts of Supabase the migrations rely on. Not applied in real Supabase."
- [ ] **Step 2: Global setup.** If `TEST_DATABASE_URL` is set, use that server. Otherwise: find PG binaries (`PG_BIN` env, else `/usr/lib/postgresql/16/bin`, else `pg_config --bindir`), `initdb` a cluster in a temp dir (run as the `postgres` OS user via `runuser -u postgres --` when the process is root), start it on port `54329` with `pg_ctl`, create database `study_template`, apply the shim then every file in `supabase/migrations/*.sql` in name order, and mark it as a template. Teardown stops the cluster and removes the dir. Expose the connection string to tests via `provide('pgUrl', …)`.
- [ ] **Step 3: Write the failing test** `supabase/migrations/profiles.db.test.ts`:

```ts
test("creating an auth user creates a profile with email_opt_in true", async () => {
  const db = await freshDb(); const id = await insertUser(db);
  const { rows } = await db.query("select email_opt_in, onboarded_at from profiles where id=$1", [id]);
  expect(rows).toEqual([{ email_opt_in: true, onboarded_at: null }]);
});
test("a user can read and update only their own profile", async () => {
  const db = await freshDb(); const a = await insertUser(db); const b = await insertUser(db);
  await asUser(db, a);
  expect((await db.query("select id from profiles")).rows).toEqual([{ id: a }]);
  const upd = await db.query("update profiles set display_name='x' where id=$1", [b]);
  expect(upd.rowCount).toBe(0);
});
test("anon cannot read profiles", async () => {
  const db = await freshDb(); await insertUser(db); await asUser(db, null);
  expect((await db.query("select * from profiles")).rows).toEqual([]);
});
```

- [ ] **Step 4: Run** `npm run test:db` → FAIL (relation "profiles" does not exist).
- [ ] **Step 5: Implement** the migration: table above, RLS on, policies `select`/`update` `using (id = auth.uid())`, grant `select, update` to `authenticated`, and an `after insert on auth.users` trigger function (`security definer`, `set search_path = public`) inserting the profile row.
- [ ] **Step 6: Run** `npm run test:db` → PASS.
- [ ] **Step 7: Commit** `git commit -am "feat(db): profiles with RLS and Postgres test harness"` (add new files first).

### Task 3: Auth, session proxy, and onboarding

**Files:**
- Create: `src/lib/supabase/{server,browser,admin}.ts`, `src/lib/auth/routes.ts`, `src/lib/auth/routes.test.ts`, `src/proxy.ts`, `src/app/(auth)/login/page.tsx`, `src/app/auth/callback/route.ts`, `src/lib/profile/onboarding.ts`, `src/lib/profile/onboarding.test.ts`, `src/app/onboarding/page.tsx`, `src/app/dashboard/page.tsx`

**Interfaces:**
- Consumes: `env`, `publicEnv` (Task 1); `profiles` (Task 2).
- Produces:
  - `createSupabaseServerClient(): Promise<SupabaseClient>` (cookie-bound, uses `await cookies()`), `createSupabaseBrowserClient(): SupabaseClient`, `createSupabaseAdminClient(): SupabaseClient` (service role, server only — file starts with `import "server-only"`).
  - `getCurrentUserId(): Promise<string | null>` in `server.ts` (uses `auth.getUser()`, never `getSession()`).
  - `redirectFor(pathname: string, s: { signedIn: boolean; onboarded: boolean }): string | null`.
  - `validateOnboarding(input: { ageConfirmed: boolean; timezone: string; displayName?: string }): { ok: true; value: { timezone: string; displayName: string | null } } | { ok: false; error: "AGE_REQUIRED" | "INVALID_TIMEZONE" }`.

- [ ] **Step 1: Write the failing tests** `routes.test.ts`:

```ts
test.each([
  ["/dashboard", { signedIn: false, onboarded: false }, "/login?next=%2Fdashboard"],
  ["/login", { signedIn: true, onboarded: true }, "/dashboard"],
  ["/login", { signedIn: true, onboarded: false }, "/onboarding"],
  ["/dashboard", { signedIn: true, onboarded: false }, "/onboarding"],
  ["/onboarding", { signedIn: true, onboarded: true }, "/dashboard"],
  ["/dashboard", { signedIn: true, onboarded: true }, null],
  ["/", { signedIn: false, onboarded: false }, null],
  ["/pay/abc", { signedIn: false, onboarded: false }, null],         // parents have no account
  ["/pay/manage/abc", { signedIn: false, onboarded: false }, null],
  ["/api/stripe/webhook", { signedIn: false, onboarded: false }, null],
  ["/auth/callback", { signedIn: false, onboarded: false }, null],
])("%s %o -> %s", (p, s, want) => expect(redirectFor(p, s)).toBe(want));
```

  and `onboarding.test.ts`:

```ts
test("requires age confirmation", () =>
  expect(validateOnboarding({ ageConfirmed: false, timezone: "America/Chicago" })).toEqual({ ok: false, error: "AGE_REQUIRED" }));
test("rejects unknown time zones", () =>
  expect(validateOnboarding({ ageConfirmed: true, timezone: "Mars/Olympus" })).toEqual({ ok: false, error: "INVALID_TIMEZONE" }));
test("trims display name, empty becomes null", () =>
  expect(validateOnboarding({ ageConfirmed: true, timezone: "America/New_York", displayName: "  " }))
    .toEqual({ ok: true, value: { timezone: "America/New_York", displayName: null } }));
```

- [ ] **Step 2: Run** `npx vitest run src/lib/auth src/lib/profile` → FAIL.
- [ ] **Step 3: Implement** `redirectFor` (public prefixes: `/`, `/login`, `/auth/`, `/pay/`, `/api/stripe/`; API routes other than these return `null` — they answer 401 themselves) and `validateOnboarding` (time zone valid iff `Intl.supportedValuesOf("timeZone")` includes it or `"UTC"`).
- [ ] **Step 4: Run** the same tests → PASS.
- [ ] **Step 5: Wire it up.**
  - Supabase clients per the `@supabase/ssr` docs for the installed version.
  - `src/proxy.ts`: Next 16 renamed `middleware.ts` → `proxy.ts` with an exported `proxy` function; confirm against `node_modules/next/dist/docs` or the Next 16 upgrade notes before writing. It refreshes the session cookie, reads `onboarded_at` for signed-in users, and applies `redirectFor`. Matcher excludes `_next/static`, `_next/image`, `favicon.ico`, image files.
  - Login page: email+password sign-up/sign-in form and "Continue with Google" (`signInWithOAuth({ provider: "google", options: { redirectTo: APP_URL + "/auth/callback" } })`, no Classroom scopes — spec §6.1 keeps login minimal).
  - `/auth/callback`: `exchangeCodeForSession`, then redirect to `next` param (only same-origin relative paths) or `/dashboard`.
  - Onboarding page: display name, "I am 13 or older" checkbox (copy: "You must be 13 or older to use Study App."), time zone prefilled from `Intl.DateTimeFormat().resolvedOptions().timeZone` with a select to change it. A server action `saveOnboarding(formData)` runs `validateOnboarding`, then updates the profile with `timezone`, `display_name`, `age_confirmed_at = now()`, `onboarded_at = now()`. On `AGE_REQUIRED`, show the message and do not save.
  - Dashboard: placeholder "Welcome, {name}" with sign-out.
  - README: Supabase project setup (enable Email + Google providers, redirect URL `/auth/callback`, apply migrations with `supabase db push`).
- [ ] **Step 6: Verify** `npm run test && npm run typecheck && npm run lint && npm run build` → all pass. (`next build` needs the env vars; use `.env.example` values copied to `.env.local`.)
- [ ] **Step 7: Commit** `git commit -m "feat(auth): email/Google sign-in, session proxy, 13+ onboarding"`

### ✅ Milestone A review
Run the two-stage self-review (stage 1 functional: spec §3 age gate, §6.1 steps 1 and 3, all tests green; stage 2 code quality) via superpowers:requesting-code-review before starting Milestone B.

---

## Milestone B — Paywall (strict TDD)

### Task 4: Subscriptions table and entitlement rule

**Files:**
- Create: `src/lib/billing/entitlement.ts`, `src/lib/billing/entitlement.test.ts`, `supabase/migrations/20261203000002_billing.sql`, `supabase/migrations/billing.db.test.ts`

**Interfaces:**
- Produces:
  - `PREMIUM_STATUSES: readonly ["active", "trialing", "past_due"]`; `isPremiumStatus(status: string | null | undefined): boolean`.
  - Table `public.subscriptions(user_id uuid pk references auth.users on delete cascade, stripe_customer_id text unique, stripe_subscription_id text unique, status text, price_id text, current_period_end timestamptz, cancel_at_period_end boolean not null default false, payer_email text, duplicate_subscription_ids text[] not null default '{}', updated_at timestamptz not null default now())`.
  - Table `public.stripe_events(event_id text pk, type text not null, processed_at timestamptz not null default now())`.
  - SQL `public.is_premium(p_user uuid) returns boolean` (stable, `security definer`, `set search_path = public`).

- [ ] **Step 1: Write the failing tests.** `entitlement.test.ts`:

```ts
test.each([
  ["active", true], ["trialing", true], ["past_due", true],
  ["incomplete", false], ["incomplete_expired", false], ["unpaid", false],
  ["canceled", false], ["paused", false], [null, false], [undefined, false], ["", false],
])("%s -> %s", (s, want) => expect(isPremiumStatus(s)).toBe(want));
```

  `billing.db.test.ts`:

```ts
test("is_premium mirrors the TS rule for every status", async () => {
  const db = await freshDb();
  for (const [status, want] of [["active",true],["trialing",true],["past_due",true],["unpaid",false],["canceled",false]] as const) {
    const u = await insertUser(db);
    await db.query("insert into subscriptions(user_id,status) values ($1,$2)", [u, status]);
    expect((await db.query("select is_premium($1) p", [u])).rows[0].p).toBe(want);
  }
});
test("no subscription row means not premium", async () => {
  const db = await freshDb(); const u = await insertUser(db);
  expect((await db.query("select is_premium($1) p", [u])).rows[0].p).toBe(false);
});
test("a student can read their own subscription but cannot write it", async () => {
  const db = await freshDb(); const u = await insertUser(db);
  await db.query("insert into subscriptions(user_id,status) values ($1,'canceled')", [u]);
  await asUser(db, u);
  expect((await db.query("select status from subscriptions")).rows).toEqual([{ status: "canceled" }]);
  await expect(db.query("update subscriptions set status='active'")).rejects.toThrow(/permission denied/);
});
test("students cannot read stripe_events", async () => {
  const db = await freshDb(); const u = await insertUser(db); await asUser(db, u);
  await expect(db.query("select * from stripe_events")).rejects.toThrow(/permission denied/);
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/billing/entitlement.test.ts && npm run test:db` → FAIL.
- [ ] **Step 3: Implement** `isPremiumStatus` and the migration (RLS on both tables; `authenticated` gets `select` on `subscriptions` with policy `user_id = auth.uid()`, nothing on `stripe_events`; all grants to `service_role`). `is_premium` uses `status in ('active','trialing','past_due')` with a comment pointing at `entitlement.ts` as the twin.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(billing): subscriptions table and premium entitlement rule"`

### Task 5: Atomic daily help uses and AI usage

**Files:**
- Create: `supabase/migrations/20261203000003_usage.sql`, `supabase/migrations/usage.db.test.ts`

**Interfaces:**
- Consumes: `is_premium` (Task 4), `profiles.timezone` (Task 2).
- Produces:
  - Tables: `daily_usage(user_id uuid, local_date date, uses_consumed int not null default 0, primary key(user_id, local_date))`; `help_use_grants(user_id uuid, thread_id uuid, local_date date, created_at timestamptz default now(), primary key(user_id, thread_id, local_date))`; `ai_usage(user_id uuid, usage_date date, messages int not null default 0, input_tokens bigint not null default 0, output_tokens bigint not null default 0, primary key(user_id, usage_date))`. All service-role only (RLS on; `authenticated` may `select` own `daily_usage` rows so the UI can show "2 of 3 left").
  - `public.consume_help_use(p_user uuid, p_thread uuid, p_now timestamptz default now()) returns table(allowed boolean, charged boolean, remaining int, resets_at timestamptz)` — `remaining` is `null` for premium.
  - `public.record_ai_message(p_user uuid, p_input_tokens int, p_output_tokens int, p_now timestamptz default now()) returns int` — upserts today's (UTC) row, returns messages today after increment.
  - `public.ai_messages_today(p_user uuid, p_now timestamptz default now()) returns int`.
  - Constant in SQL: free daily limit **3** (named in a comment as mirrored by `FREE_DAILY_HELP_USES` in Task 6).

- [ ] **Step 1: Write the failing tests** `usage.db.test.ts` (each test uses `freshDb()` and `insertUser(db, { timezone: "America/Los_Angeles" })` unless noted; `call(u, thread, now)` is a local helper running `select * from consume_help_use($1,$2,$3)`):

```ts
test("free user: 3 different threads allowed, 4th denied", async () => {
  const r = [];
  for (let i = 0; i < 4; i++) r.push(await call(u, uuid(), "2026-12-03T18:00:00Z"));
  expect(r.map(x => [x.allowed, x.charged, x.remaining])).toEqual([[true,true,2],[true,true,1],[true,true,0],[false,false,0]]);
});
test("same thread again the same local day is free", async () => {
  const t = uuid();
  await call(u, t, "2026-12-03T18:00:00Z");
  expect(await call(u, t, "2026-12-03T23:00:00Z")).toMatchObject({ allowed: true, charged: false, remaining: 2 });
});
test("same thread on the next local day costs a use", async () => {
  const t = uuid();
  await call(u, t, "2026-12-03T18:00:00Z");
  expect(await call(u, t, "2026-12-04T18:00:00Z")).toMatchObject({ allowed: true, charged: true, remaining: 2 });
});
test("day boundary is the student's local midnight, not UTC", async () => {
  // 07:30Z Dec 4 is still Dec 3 23:30 in Los Angeles
  for (let i = 0; i < 3; i++) await call(u, uuid(), "2026-12-03T18:00:00Z");
  expect((await call(u, uuid(), "2026-12-04T07:30:00Z")).allowed).toBe(false);
  expect((await call(u, uuid(), "2026-12-04T08:00:00Z")).allowed).toBe(true); // 00:00 PST Dec 4
});
test("resets_at is the next local midnight", async () => {
  expect((await call(u, uuid(), "2026-12-03T18:00:00Z")).resets_at.toISOString()).toBe("2026-12-04T08:00:00.000Z");
});
test("premium is always allowed, never charged, remaining null", async () => {
  await db.query("insert into subscriptions(user_id,status) values ($1,'active')", [u]);
  for (let i = 0; i < 5; i++)
    expect(await call(u, uuid(), "2026-12-03T18:00:00Z")).toMatchObject({ allowed: true, charged: false, remaining: null });
});
test("missing or invalid time zone falls back to UTC days", async () => {          // Review Focus 3
  const v = await insertUser(db, { timezone: null }); const w = await insertUser(db, { timezone: "Mars/Olympus" });
  for (const x of [v, w]) expect((await call(x, uuid(), "2026-12-03T23:59:00Z")).resets_at.toISOString()).toBe("2026-12-04T00:00:00.000Z");
});
test("20 concurrent calls on separate connections allow exactly 3", async () => {
  const clients = await Promise.all(Array.from({ length: 20 }, () => connectSameDb(db)));
  const res = await Promise.all(clients.map(c => c.query("select * from consume_help_use($1,$2,$3)", [u, uuid(), "2026-12-03T18:00:00Z"])));
  expect(res.filter(r => r.rows[0].allowed).length).toBe(3);
});
test("a grant on user A's thread does not make it free for user B", async () => {
  const b = await insertUser(db, { timezone: "UTC" }); const t = uuid();
  await call(u, t, "2026-12-03T18:00:00Z");
  expect((await call(b, t, "2026-12-03T18:00:00Z")).charged).toBe(true);
});
test("authenticated students cannot call consume_help_use or record_ai_message", async () => {
  await asUser(db, u);
  await expect(db.query("select * from consume_help_use($1,$2)", [u, uuid()])).rejects.toThrow(/permission denied/);
  await expect(db.query("select record_ai_message($1,1,1)", [u])).rejects.toThrow(/permission denied/);
});
test("record_ai_message counts messages per UTC day", async () => {
  await db.query("select record_ai_message($1,10,20,'2026-12-03T10:00:00Z')", [u]);
  expect((await db.query("select record_ai_message($1,1,1,'2026-12-03T22:00:00Z') n", [u])).rows[0].n).toBe(2);
  expect((await db.query("select ai_messages_today($1,'2026-12-04T01:00:00Z') n", [u])).rows[0].n).toBe(0);
});
```

  Add `connectSameDb(db): Promise<pg.Client>` to `test/db/helpers.ts` (new connection to the same database).

- [ ] **Step 2: Run** `npm run test:db` → FAIL.
- [ ] **Step 3: Implement** the migration. `consume_help_use` (plpgsql, `security definer`, `set search_path = public`, `execute` revoked from `public`/`anon`/`authenticated`, granted to `service_role`) does, in one transaction:
  1. Resolve time zone: profile's `timezone` if `exists (select 1 from pg_timezone_names where name = tz)`, else `'UTC'`. `local_date := (p_now at time zone tz)::date`; `resets_at := ((local_date + 1)::timestamp at time zone tz)`.
  2. If `is_premium(p_user)`: return `(true, false, null, resets_at)`.
  3. `insert into daily_usage(user_id, local_date) values (…) on conflict do nothing`, then `select … for update` that row (this lock serialises concurrent calls for the user).
  4. If a `help_use_grants` row exists for `(p_user, p_thread, local_date)`: return `(true, false, 3 - uses_consumed, resets_at)`.
  5. If `uses_consumed >= 3`: return `(false, false, 0, resets_at)`.
  6. Otherwise increment, insert the grant, return `(true, true, 3 - new_uses, resets_at)`.
- [ ] **Step 4: Run** `npm run test:db` → PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(paywall): atomic daily help uses in student time zone, AI usage counters"`

### Task 6: Server-side AI gate

**Files:**
- Create: `src/lib/paywall/{features,types,gate,with-ai-gate,supabase-repo,test-fakes}.ts`, `src/lib/paywall/gate.test.ts`, `src/lib/paywall/with-ai-gate.test.ts`

**Interfaces:**
- Consumes: SQL functions from Tasks 4–5 (via `supabase.rpc`), `getCurrentUserId` (Task 3).
- Produces:
  - `type AiFeature = "help" | "notes_generation" | "study_guide"`; `FEATURE_ACCESS: Record<AiFeature, "metered" | "premium">` = `{ help: "metered", notes_generation: "premium", study_guide: "premium" }`; `FREE_DAILY_HELP_USES = 3`; `FAIR_USE_DAILY_MESSAGES = 200`.
  - `interface PaywallRepo { isPremium(userId: string): Promise<boolean>; consumeHelpUse(userId: string, threadId: string, now: Date): Promise<{ allowed: boolean; charged: boolean; remaining: number | null; resetsAt: Date }>; aiMessagesToday(userId: string, now: Date): Promise<number>; }`
  - `type UpgradeRequiredBody = { code: "UPGRADE_REQUIRED"; reason: "DAILY_LIMIT" | "PREMIUM_FEATURE"; resetsAt?: string }`; `type FairUseBody = { code: "FAIR_USE_LIMIT"; resetsAt: string }`.
  - `type GateResult = { ok: true; premium: boolean; charged: boolean; remaining: number | null } | { ok: false; status: 402; body: UpgradeRequiredBody } | { ok: false; status: 429; body: FairUseBody }`.
  - `gateAi(repo: PaywallRepo, req: { userId: string; feature: AiFeature; threadId?: string; now?: Date }): Promise<GateResult>`.
  - `withAiGate(feature: AiFeature, handler: (req: Request, ctx: { userId: string; gate: Extract<GateResult, { ok: true }> }) => Promise<Response>, opts: { getThreadId?: (req: Request) => Promise<string>; deps?: { getUserId: () => Promise<string | null>; repo: PaywallRepo; now?: () => Date } }): (req: Request) => Promise<Response>` — defaults `deps` to the real Supabase-backed implementations.
  - `supabasePaywallRepo(admin: SupabaseClient): PaywallRepo`.

- [ ] **Step 1: Write the failing tests** `gate.test.ts` with an in-memory `fakeRepo({ premium?: boolean; usesLeft?: number; messagesToday?: number })` that records calls:

```ts
test("free user with uses left: help allowed and charged", async () => {
  expect(await gateAi(fakeRepo({ usesLeft: 3 }), { userId: "u", feature: "help", threadId: "t" }))
    .toEqual({ ok: true, premium: false, charged: true, remaining: 2 });
});
test("free user out of uses: 402 DAILY_LIMIT with resetsAt", async () => {
  const r = await gateAi(fakeRepo({ usesLeft: 0 }), { userId: "u", feature: "help", threadId: "t" });
  expect(r).toEqual({ ok: false, status: 402, body: { code: "UPGRADE_REQUIRED", reason: "DAILY_LIMIT", resetsAt: expect.any(String) } });
});
test.each(["notes_generation", "study_guide"] as const)("free user, %s: 402 PREMIUM_FEATURE and no use consumed", async f => {
  const repo = fakeRepo({ usesLeft: 3 });
  expect(await gateAi(repo, { userId: "u", feature: f })).toEqual({ ok: false, status: 402, body: { code: "UPGRADE_REQUIRED", reason: "PREMIUM_FEATURE" } });
  expect(repo.calls.consumeHelpUse).toBe(0);
});
test("premium: premium features allowed", async () => {
  expect(await gateAi(fakeRepo({ premium: true }), { userId: "u", feature: "study_guide" })).toMatchObject({ ok: true, premium: true });
});
test("premium at 200 messages today: 429 FAIR_USE_LIMIT (not the upgrade modal)", async () => {
  const r = await gateAi(fakeRepo({ premium: true, messagesToday: 200 }), { userId: "u", feature: "help", threadId: "t" });
  expect(r).toMatchObject({ ok: false, status: 429, body: { code: "FAIR_USE_LIMIT" } });
});
test("help without threadId is a programming error", async () => {
  await expect(gateAi(fakeRepo({}), { userId: "u", feature: "help" })).rejects.toThrow(/threadId/);
});
```

  `with-ai-gate.test.ts`:

```ts
test("no signed-in user: 401 and handler not called", async () => { /* getUserId → null; expect status 401, handler spy not called */ });
test("gate denies: returns 402 JSON body exactly, handler not called", async () => {
  const res = await withAiGate("study_guide", handler, { deps: { getUserId: async () => "u", repo: fakeRepo({}) } })(new Request("http://x/api", { method: "POST" }));
  expect(res.status).toBe(402);
  expect(await res.json()).toEqual({ code: "UPGRADE_REQUIRED", reason: "PREMIUM_FEATURE" });
  expect(handler).not.toHaveBeenCalled();
});
test("gate allows: handler gets userId and gate result", async () => { /* expect handler called with ctx.userId "u", ctx.gate.ok true */ });
test("metered feature reads thread id via getThreadId", async () => { /* repo.consumeHelpUse called with that id */ });
```

- [ ] **Step 2: Run** `npx vitest run src/lib/paywall` → FAIL.
- [ ] **Step 3: Implement.** `gateAi` order: premium check → if premium, fair-use check (`aiMessagesToday >= FAIR_USE_DAILY_MESSAGES` → 429, `resetsAt` = next UTC midnight) → allow; if not premium: premium-only feature → 402 PREMIUM_FEATURE; `help` → `consumeHelpUse` → allowed or 402 DAILY_LIMIT. `supabasePaywallRepo` calls the RPCs with the admin client. The `fakeRepo` lives in `src/lib/paywall/test-fakes.ts` (reused by later plans).
- [ ] **Step 4: Run** → PASS. Also `npm run typecheck`.
- [ ] **Step 5: Commit** `git commit -m "feat(paywall): server-side AI gate and route wrapper"`

### Task 7: Upgrade modal and paywall-aware fetch

**Files:**
- Create: `src/components/paywall/upgrade-modal.tsx`, `src/components/paywall/upgrade-modal.test.tsx`, `src/lib/paywall/client.tsx`, `src/lib/paywall/client.test.tsx`
- Modify: `src/app/layout.tsx` (wrap in `PaywallProvider`)

**Interfaces:**
- Consumes: `UpgradeRequiredBody` (Task 6).
- Produces:
  - `<UpgradeModal open reason resetsAt? onOpenChange onUpgrade onAskParent />` (presentational).
  - `<PaywallProvider>` and `usePaywallFetch(): (input: RequestInfo, init?: RequestInit) => Promise<Response>` — on a 402 with `code: "UPGRADE_REQUIRED"` it opens the modal and still returns the response; other statuses pass through. On 429 `FAIR_USE_LIMIT` it shows a toast "You've hit today's limit. It resets tomorrow."
  - The provider's upgrade action `POST /api/billing/checkout` then `window.location.assign(url)`; ask-parent action opens a small email form posting to `/api/billing/parent-link` (routes built in Tasks 8 and 11).

- [ ] **Step 1: Write the failing tests.**

```tsx
test("DAILY_LIMIT copy shows when uses reset", () => {
  render(<UpgradeModal open reason="DAILY_LIMIT" resetsAt="2026-12-04T08:00:00Z" onOpenChange={()=>{}} onUpgrade={()=>{}} onAskParent={()=>{}} />);
  expect(screen.getByRole("heading", { name: "You've used your 3 free help sessions today" })).toBeInTheDocument();
  expect(screen.getByText(/resets at/i)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Upgrade for $9.99/month" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Ask a parent to pay" })).toBeInTheDocument();
});
test("PREMIUM_FEATURE copy", () => {
  render(<UpgradeModal open reason="PREMIUM_FEATURE" /* … */ />);
  expect(screen.getByRole("heading", { name: "This is a Premium feature" })).toBeInTheDocument();
});
test("usePaywallFetch opens the modal on 402 UPGRADE_REQUIRED", async () => {
  // mock global fetch → 402 {code:"UPGRADE_REQUIRED",reason:"DAILY_LIMIT",resetsAt:"…"}; a test component calls the hook on click
  // expect dialog heading to appear and the returned Response status 402
});
test("usePaywallFetch passes other responses through without a modal", async () => { /* 200 → no dialog */ });
```

- [ ] **Step 2: Run** `npx vitest run src/components/paywall src/lib/paywall/client.test.tsx` → FAIL.
- [ ] **Step 3: Implement** with shadcn `Dialog` and `sonner` toast. `resetsAt` is shown with `toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(paywall): upgrade modal and paywall-aware fetch"`

### ✅ Milestone B review
Two-stage self-review (functional against spec §5 and Global Constraints; code quality) via superpowers:requesting-code-review.

---

## Milestone C — Stripe (strict TDD)

### Task 8: Billing boundaries and Checkout

**Files:**
- Create: `src/lib/billing/{types,stripe-gateway,supabase-repo,checkout}.ts`, `src/lib/billing/test-fakes.ts`, `src/lib/billing/checkout.test.ts`, `src/lib/billing/stripe-gateway.test.ts`, `src/app/api/billing/checkout/route.ts`

**Interfaces:**
- Consumes: `isPremiumStatus` (Task 4), `env` (Task 1), `getCurrentUserId` (Task 3).
- Produces:
  - `type SubscriptionSnapshot = { id: string; customerId: string; status: string; priceId: string | null; currentPeriodEnd: Date | null; cancelAtPeriodEnd: boolean; userIdFromMetadata: string | null }`.
  - `interface BillingGateway { createCustomer(a: { email: string; userId: string }): Promise<string>; updateCustomerEmail(customerId: string, email: string): Promise<void>; createCheckoutSession(a: { customerId: string; userId: string; priceId: string; successUrl: string; cancelUrl: string; metadata?: Record<string, string> }): Promise<{ url: string }>; retrieveSubscription(id: string): Promise<SubscriptionSnapshot>; createPortalSession(a: { customerId: string; returnUrl: string }): Promise<{ url: string }>; constructEvent(rawBody: string, signature: string): Stripe.Event; }`
  - `interface BillingRepo { getSubscription(userId: string): Promise<SubscriptionRow | null>; getCustomerId(userId: string): Promise<string | null>; setCustomerId(userId: string, customerId: string): Promise<void>; findUserByCustomer(customerId: string): Promise<string | null>; writeSubscription(userId: string, snap: SubscriptionSnapshot): Promise<void>; addDuplicate(userId: string, subscriptionId: string): Promise<void>; setPayerEmail(userId: string, email: string): Promise<void>; hasProcessedEvent(id: string): Promise<boolean>; markEventProcessed(id: string, type: string): Promise<void>; }` where `type SubscriptionRow = { userId: string; stripeCustomerId: string | null; stripeSubscriptionId: string | null; status: string | null; priceId: string | null; currentPeriodEnd: Date | null; cancelAtPeriodEnd: boolean; payerEmail: string | null; duplicateSubscriptionIds: string[] }`.
  - `type CheckoutDeps = { repo: BillingRepo; gateway: BillingGateway; priceId: string; appUrl: string }`.
  - `startCheckout(deps: CheckoutDeps, a: { userId: string; email: string; payer?: { email: string; parentLinkId: string } }): Promise<{ kind: "redirect"; url: string } | { kind: "already_premium" }>`.
  - `makeFakeBilling()` in `test-fakes.ts` → `{ repo, gateway, state }` in-memory, reused by Tasks 9–11.

- [ ] **Step 1: Write the failing tests** `checkout.test.ts`:

```ts
test("creates a customer on first checkout and stores it", async () => {
  const f = makeFakeBilling();
  const r = await startCheckout(deps(f), { userId: "u1", email: "s@x.com" });
  expect(r).toEqual({ kind: "redirect", url: expect.stringContaining("checkout") });
  expect(f.state.customers).toEqual([{ id: "cus_1", email: "s@x.com", userId: "u1" }]);
  expect(await f.repo.getCustomerId("u1")).toBe("cus_1");
});
test("reuses the existing customer", async () => { /* second call → still 1 customer */ });
test("session carries user id for webhooks and correct URLs", async () => {
  const f = makeFakeBilling(); await startCheckout(deps(f), { userId: "u1", email: "s@x.com" });
  expect(f.state.checkoutSessions[0]).toMatchObject({
    userId: "u1", priceId: "price_123",
    successUrl: "http://localhost:3000/billing/success?session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "http://localhost:3000/dashboard?checkout=canceled",
  });
});
test("already premium: no session created", async () => {
  const f = makeFakeBilling(); f.state.subs.set("u1", { status: "past_due" });
  expect(await startCheckout(deps(f), { userId: "u1", email: "s@x.com" })).toEqual({ kind: "already_premium" });
  expect(f.state.checkoutSessions).toHaveLength(0);
});
test("parent payer: billing email set to parent, link id in metadata", async () => {
  const f = makeFakeBilling();
  await startCheckout(deps(f), { userId: "u1", email: "s@x.com", payer: { email: "p@x.com", parentLinkId: "pl_1" } });
  expect(f.state.customers[0].email).toBe("p@x.com");
  expect(f.state.checkoutSessions[0].metadata).toEqual({ parent_link_id: "pl_1" });
});
```

  `stripe-gateway.test.ts` (uses a real `Stripe` instance only for its pure helpers; no network):

```ts
test("constructEvent verifies a correctly signed payload", () => {
  const payload = JSON.stringify({ id: "evt_1", object: "event", type: "invoice.paid", data: { object: {} } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_test" });
  expect(stripeGateway(stripe, "whsec_test").constructEvent(payload, header).id).toBe("evt_1");
});
test("constructEvent rejects a bad signature", () => {
  expect(() => stripeGateway(stripe, "whsec_test").constructEvent("{}", "t=1,v1=bad")).toThrow();
});
test("toSnapshot reads period end from the first subscription item", () => {
  // Stripe API ≥ 2025-03-31 moved current_period_end onto items
  expect(toSnapshot(subFixture({ itemPeriodEnd: 1767225600, metadata: { user_id: "u1" } })))
    .toMatchObject({ currentPeriodEnd: new Date(1767225600 * 1000), userIdFromMetadata: "u1" });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/billing` → FAIL.
- [ ] **Step 3: Implement.**
  - `stripeGateway(stripe: Stripe, webhookSecret: string): BillingGateway` and exported `toSnapshot(sub: Stripe.Subscription): SubscriptionSnapshot`. Checkout session: `mode: "subscription"`, `customer`, `client_reference_id: userId`, `line_items: [{ price, quantity: 1 }]`, `subscription_data: { metadata: { user_id } }`, `metadata`, `allow_promotion_codes: false`.
  - `startCheckout`: premium → `already_premium`. Customer: reuse or create (email = payer email if present, else student). If customer exists and a payer is given → `updateCustomerEmail`.
  - `supabaseBillingRepo(admin)`. Writes go through the admin client; `writeSubscription` upserts by `user_id`.
  - Route `POST /api/billing/checkout`: 401 if signed out; returns `{ url }` (200) or `{ code: "ALREADY_PREMIUM" }` (409).
- [ ] **Step 4: Run** → PASS; `npm run typecheck`.
- [ ] **Step 5: Commit** `git commit -m "feat(billing): Stripe gateway, billing repo, Checkout route"`

### Task 9: Stripe webhook handler

**Files:**
- Create: `src/lib/billing/webhook.ts`, `src/lib/billing/webhook.test.ts`, `src/app/api/stripe/webhook/route.ts`

**Interfaces:**
- Consumes: `BillingGateway`, `BillingRepo`, `makeFakeBilling` (Task 8); `isPremiumStatus` (Task 4). Calls `onParentCheckoutCompleted` (Task 11 provides it; this task accepts it as an optional dep and the test passes a spy).
- Produces: `handleStripeWebhook(deps: { repo: BillingRepo; gateway: BillingGateway; onParentCheckoutCompleted?: (a: { parentLinkId: string; userId: string }) => Promise<void>; log?: (msg: string, data?: object) => void }, rawBody: string, signature: string | null): Promise<{ status: number; body: string }>`.

- [ ] **Step 1: Write the failing tests.** Fake gateway's `constructEvent` returns the JSON-parsed body when `signature === "valid"` and throws otherwise; `f.state.stripeSubs` holds what `retrieveSubscription` returns.

```ts
test("missing or bad signature → 400, nothing written", async () => {
  expect((await handle(f, evt("invoice.paid"), null)).status).toBe(400);
  expect((await handle(f, evt("invoice.paid"), "bad")).status).toBe(400);
  expect(f.state.subs.size).toBe(0);
});
test("checkout.session.completed links customer and writes current subscription", async () => {
  f.state.stripeSubs.set("sub_1", snap({ status: "active", customerId: "cus_1" }));
  const r = await handle(f, evt("checkout.session.completed", { client_reference_id: "u1", customer: "cus_1", subscription: "sub_1", metadata: {} }));
  expect(r.status).toBe(200);
  expect(await f.repo.getCustomerId("u1")).toBe("cus_1");
  expect(f.state.subs.get("u1")).toMatchObject({ status: "active", stripeSubscriptionId: "sub_1" });
});
test.each(["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"])(
  "%s re-fetches from Stripe instead of trusting the payload", async type => {
    await f.repo.setCustomerId("u1", "cus_1");
    f.state.stripeSubs.set("sub_1", snap({ status: "canceled", customerId: "cus_1" }));
    await handle(f, evt(type, { id: "sub_1", customer: "cus_1", status: "active" }));      // stale payload
    expect(f.state.subs.get("u1")!.status).toBe("canceled");
  });
test.each(["invoice.paid", "invoice.payment_failed"])("%s syncs the invoice's subscription", async type => {
  await f.repo.setCustomerId("u1", "cus_1");
  f.state.stripeSubs.set("sub_1", snap({ status: type === "invoice.paid" ? "active" : "past_due", customerId: "cus_1" }));
  await handle(f, evt(type, { customer: "cus_1", parent: { subscription_details: { subscription: "sub_1" } } }));
  expect(isPremiumStatus(f.state.subs.get("u1")!.status)).toBe(true);   // past_due keeps access
});
test("duplicate event id → 200, processed once", async () => {
  const e = evt("customer.subscription.updated", { id: "sub_1", customer: "cus_1" }, "evt_same");
  await f.repo.setCustomerId("u1", "cus_1"); f.state.stripeSubs.set("sub_1", snap({ customerId: "cus_1" }));
  await handle(f, e); await handle(f, e);
  expect(f.state.retrieveCalls).toBe(1);
});
test("subscription event before checkout.session.completed resolves user from metadata", async () => {   // Review Focus 2
  f.state.stripeSubs.set("sub_1", snap({ status: "active", customerId: "cus_9", userIdFromMetadata: "u1" }));
  await handle(f, evt("customer.subscription.created", { id: "sub_1", customer: "cus_9" }));
  expect(f.state.subs.get("u1")!.status).toBe("active");
  expect(await f.repo.getCustomerId("u1")).toBe("cus_9");
});
test("unknown customer with no metadata → 200, logged, nothing written", async () => { /* log spy called with "unknown_customer" */ });
test("second premium subscription for same user is flagged, first kept", async () => {   // Review Focus 1
  await f.repo.setCustomerId("u1", "cus_1");
  f.state.subs.set("u1", row({ stripeSubscriptionId: "sub_1", status: "active" }));
  f.state.stripeSubs.set("sub_2", snap({ id: "sub_2", status: "active", customerId: "cus_1" }));
  await handle(f, evt("customer.subscription.created", { id: "sub_2", customer: "cus_1" }));
  expect(f.state.subs.get("u1")).toMatchObject({ stripeSubscriptionId: "sub_1", duplicateSubscriptionIds: ["sub_2"] });
});
test("a canceled subscription replaced by a new active one is not a duplicate", async () => { /* existing sub_1 canceled → sub_2 written */ });
test("internal failure → 500 and event NOT marked processed (Stripe retries)", async () => {
  f.gateway.retrieveSubscription = async () => { throw new Error("stripe down"); };
  await f.repo.setCustomerId("u1", "cus_1");
  const e = evt("customer.subscription.updated", { id: "sub_1", customer: "cus_1" }, "evt_x");
  expect((await handle(f, e)).status).toBe(500);
  expect(await f.repo.hasProcessedEvent("evt_x")).toBe(false);
});
test("parent checkout completion calls onParentCheckoutCompleted", async () => { /* metadata.parent_link_id "pl_1" → spy called with {parentLinkId:"pl_1", userId:"u1"} */ });
test("unhandled event types → 200 and marked processed", async () => { /* "customer.created" */ });
```

- [ ] **Step 2: Run** `npx vitest run src/lib/billing/webhook.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Flow: verify (400 on failure) → `hasProcessedEvent` (200 if seen) → dispatch → `markEventProcessed` → 200; any thrown error → log + 500 without marking. Subscription id per event type: checkout session `.subscription`; subscription events `.id`; invoices `.parent.subscription_details.subscription` (Stripe API ≥ 2025-03-31 shape). User resolution: `client_reference_id` (checkout) → `findUserByCustomer` → `snapshot.userIdFromMetadata` (then `setCustomerId`). Duplicate rule: existing row has a different subscription id whose status is premium AND the new snapshot is premium → `addDuplicate`, else `writeSubscription`.
  Route: `export const runtime = "nodejs"`; read `await req.text()` (raw body — never `req.json()`), header `stripe-signature`, return `new Response(body, { status })`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(billing): verified, idempotent, order-safe Stripe webhooks"`

### Task 10: Success page, status endpoint, and Customer Portal

**Files:**
- Create: `src/lib/billing/portal.ts`, `src/lib/billing/portal.test.ts`, `src/app/api/billing/status/route.ts`, `src/app/api/billing/portal/route.ts`, `src/app/billing/success/page.tsx`, `src/app/billing/success/activation-poller.tsx`, `src/app/billing/success/activation-poller.test.tsx`, `src/app/settings/billing/page.tsx`

**Interfaces:**
- Consumes: `BillingRepo`, `BillingGateway` (Task 8), `isPremiumStatus` (Task 4).
- Produces:
  - `GET /api/billing/status` → `{ premium: boolean; status: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean; paidByParent: boolean }`.
  - `type PortalDeps = { repo: BillingRepo; gateway: BillingGateway; appUrl: string }`.
  - `openPortal(deps: PortalDeps, userId: string): Promise<{ url: string } | { kind: "no_customer" }>` (return URL `APP_URL/settings/billing`).
  - `<ActivationPoller fetchStatus={() => Promise<{ premium: boolean }>} intervalMs={2000} timeoutMs={30000} />`.

- [ ] **Step 1: Write the failing tests.**

```ts
test("openPortal with no customer → no_customer", async () => { /* … */ });
test("openPortal returns portal url with settings return url", async () => {
  // expect f.state.portalSessions[0].returnUrl === "http://localhost:3000/settings/billing"
});
```

```tsx
test("shows success once status turns premium", async () => {
  vi.useFakeTimers(); const fetchStatus = vi.fn().mockResolvedValueOnce({ premium: false }).mockResolvedValue({ premium: true });
  render(<ActivationPoller fetchStatus={fetchStatus} intervalMs={2000} timeoutMs={30000} />);
  expect(screen.getByText("Activating Premium…")).toBeInTheDocument();
  await vi.advanceTimersByTimeAsync(2000);
  expect(screen.getByText("You're Premium! 🎉")).toBeInTheDocument();
});
test("after 30 s without activation shows the delayed message and stops polling", async () => {   // Review Focus 5
  // fetchStatus always {premium:false}; advance 30_000 → text "Payment received — activation is taking longer than usual. Refresh in a minute."
  // advance another 10_000 → fetchStatus call count unchanged
});
```

- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Settings page shows plan, renewal/cancel date, "Manage billing" (POST `/api/billing/portal` → redirect). When `paidByParent` (`payer_email` set), clicking "Manage billing" first shows a confirm dialog: "A parent pays for this plan. Changes or cancellation will affect their card. Continue?" (spec §7.4). Success page never trusts the redirect — it only renders `ActivationPoller` against `/api/billing/status`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(billing): activation poller, status endpoint, customer portal"`

### Task 11: Email sender and "Ask a parent to pay" links

**Files:**
- Create: `src/lib/email/sender.ts`, `src/lib/email/sender.test.ts`, `supabase/migrations/20261203000004_parent_links.sql`, `supabase/migrations/parent_links.db.test.ts`, `src/lib/billing/parent-links.ts`, `src/lib/billing/parent-links.test.ts`, `src/app/api/billing/parent-link/route.ts`, `src/app/pay/[token]/page.tsx`, `src/app/pay/manage/[token]/route.ts`
- Modify: `src/app/api/stripe/webhook/route.ts` (pass `onParentCheckoutCompleted`), `src/lib/billing/types.ts` (extend `BillingRepo`), `src/lib/billing/test-fakes.ts`

**Interfaces:**
- Consumes: `startCheckout`, `openPortal`, `BillingRepo`, `makeFakeBilling` (Tasks 8, 10); `handleStripeWebhook` dep slot (Task 9).
- Produces:
  - `interface EmailSender { send(m: { to: string; subject: string; text: string }): Promise<void> }`; `resendSender(apiKey: string, from: string): EmailSender`; `consoleSender(): EmailSender` (used when `RESEND_API_KEY` is unset); `memorySender()` for tests (exposes `.sent`).
  - Table `parent_links(id uuid pk default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade, kind text not null check (kind in ('pay','manage')), token_hash text not null unique, parent_email text not null, expires_at timestamptz not null, used_at timestamptz, created_at timestamptz not null default now())`, service-role only.
  - `BillingRepo` additions: `createParentLink(a: { userId; kind: "pay" | "manage"; tokenHash; parentEmail; expiresAt: Date }): Promise<string /* id */>`; `findParentLinkByHash(hash: string): Promise<ParentLink | null>`; `getParentLink(id: string): Promise<ParentLink | null>`; `markParentLinkUsed(id: string, at: Date): Promise<boolean /* false if already used */>`; `countPayLinksSince(userId: string, since: Date): Promise<number>` (called with `now − 24h`).
  - `PARENT_PAY_LINK_TTL_DAYS = 7`; `PARENT_LINKS_PER_DAY = 3`; `MANAGE_LINK_TTL_DAYS = 400`.
  - `requestParentPayLink(deps: { repo: BillingRepo; email: EmailSender; appUrl: string; now: () => Date; studentName: string }, a: { userId: string; parentEmail: string }): Promise<{ kind: "sent" } | { kind: "rate_limited" } | { kind: "already_premium" } | { kind: "invalid_email" }>`.
  - `redeemParentPayLink(deps: CheckoutDeps & { now: () => Date }, token: string): Promise<{ kind: "redirect"; url: string } | { kind: "already_premium" } | { kind: "expired" } | { kind: "used" } | { kind: "invalid" }>`.
  - `onParentCheckoutCompleted(deps: { repo: BillingRepo; email: EmailSender; appUrl: string; now: () => Date }): (a: { parentLinkId: string; userId: string }) => Promise<void>` — marks the pay link used, sets payer email, creates a manage link, emails it. Does nothing if the link was already used (idempotent: no second email).
  - `openParentManage(deps: PortalDeps & { now: () => Date }, token: string): Promise<{ url: string } | { kind: "invalid" }>`.
  - Tokens: 32 random bytes, base64url; only `sha256` hex stored.

- [ ] **Step 1: Write the failing tests.** `parent-links.test.ts` (fixed `now = 2026-12-03T12:00:00Z`):

```ts
test("sends an email with a /pay/ link and stores only the token hash", async () => {
  const r = await requestParentPayLink(d, { userId: "u1", parentEmail: "mom@x.com" });
  expect(r).toEqual({ kind: "sent" });
  const msg = mail.sent[0];
  expect(msg.to).toBe("mom@x.com");
  const token = msg.text.match(/\/pay\/([A-Za-z0-9_-]{43})/)![1];
  expect(f.state.parentLinks[0].tokenHash).toBe(sha256hex(token));
  expect(f.state.parentLinks[0].expiresAt.toISOString()).toBe("2026-12-10T12:00:00.000Z");
});
test("invalid email rejected", async () => expect((await requestParentPayLink(d, { userId: "u1", parentEmail: "nope" })).kind).toBe("invalid_email"));
test("4th link in a day is rate limited", async () => {   // Review Focus 4
  for (let i = 0; i < 3; i++) await requestParentPayLink(d, { userId: "u1", parentEmail: `p${i}@x.com` });
  expect(await requestParentPayLink(d, { userId: "u1", parentEmail: "p4@x.com" })).toEqual({ kind: "rate_limited" });
  expect(mail.sent).toHaveLength(3);
});
test("already premium student cannot send a pay link", async () => { /* sub status active → already_premium, no email */ });
test("redeem valid link → checkout with parent as payer", async () => {
  const token = await sentToken();
  expect(await redeemParentPayLink(d, token)).toMatchObject({ kind: "redirect" });
  expect(f.state.checkoutSessions[0].metadata).toEqual({ parent_link_id: f.state.parentLinks[0].id });
  expect(f.state.customers[0].email).toBe("mom@x.com");
});
test("redeem can be opened again if the parent abandoned checkout", async () => { /* two redeems → two redirects */ });
test("redeem after 7 days → expired", async () => { /* now + 7d + 1s */ });
test("redeem after payment → used", async () => { /* markParentLinkUsed then redeem */ });
test("redeem when student became premium meanwhile → already_premium, no session", async () => { /* … */ });
test("redeem unknown token → invalid", async () => { /* … */ });
test("checkout completion marks link used, records payer, emails a manage link once", async () => {
  const cb = onParentCheckoutCompleted(d);
  await cb({ parentLinkId: id, userId: "u1" }); await cb({ parentLinkId: id, userId: "u1" });
  expect(f.state.subs.get("u1")!.payerEmail).toBe("mom@x.com");
  expect(mail.sent.filter(m => m.text.includes("/pay/manage/"))).toHaveLength(1);
});
test("manage link opens the portal; pay token used as manage token → invalid", async () => { /* kinds are not interchangeable */ });
```

  `parent_links.db.test.ts`: students cannot select or insert `parent_links` (permission denied); `token_hash` unique.
  `sender.test.ts`: `consoleSender` logs `to` and `subject`; `memorySender` records messages.

- [ ] **Step 2: Run** `npx vitest run src/lib/billing/parent-links.test.ts src/lib/email && npm run test:db` → FAIL.
- [ ] **Step 3: Implement** functions, migration, and routes:
  - `POST /api/billing/parent-link` `{ parentEmail }` → 200 `{ ok: true }` | 429 | 409 `ALREADY_PREMIUM` | 400.
  - `/pay/[token]` server page: runs `redeemParentPayLink`; `redirect` → `redirect(url)`; other kinds render friendly copy (expired: "This link has expired. Ask your student to send a new one."; used: "This plan is already paid for — thank you!"; already_premium: "Your student already has Premium. No payment needed."; invalid: "This link isn't valid.").
  - `/pay/manage/[token]` GET route → 303 to the portal URL or the invalid page.
  - Email copy — pay link: subject "{studentName} is asking you to pay for Study App Premium", body names the price ($9.99/month, cancel anytime) and the link. Manage link: subject "Your Study App Premium receipt and management link".
  - Wire `onParentCheckoutCompleted` into the webhook route; choose `resendSender` when `RESEND_API_KEY` is set, else `consoleSender`.
- [ ] **Step 4: Run** `npm run test && npm run typecheck && npm run lint && npm run build` → all pass.
- [ ] **Step 5: README:** Stripe test-mode setup — create product + $9.99 monthly price, set `STRIPE_PRICE_ID`; enable Customer Portal (cancel + update payment method); local webhooks via `stripe listen --forward-to localhost:3000/api/stripe/webhook --events checkout.session.completed,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,invoice.paid,invoice.payment_failed`; test card `4242 4242 4242 4242`; failed-renewal test card `4000 0000 0000 0341`.
- [ ] **Step 6: Commit** `git commit -m "feat(billing): ask-a-parent pay and manage links with email"`

### ✅ Milestone C review
Two-stage self-review (functional against spec §7 and Review Focus 1, 2, 4, 5; code quality), then superpowers:finishing-a-development-branch.

---

## Later plans (written after this one ships, each against the same spec)

Work deferred from this plan, grouped by target plan (including what must be done before live Stripe keys): [carry-forward.md](carry-forward.md).

| Plan | Spec sections | Delivers |
|---|---|---|
| 2 — Decks & tests | §6.6 (free part), §6.3 manual add + confirm UI, due-date dashboard | Decks/cards CRUD, FSRS reviews, manual tests, dashboard |
| 3 — Classroom | §6.1 step 2, §6.2, §6.3 detection; background-AI caps (§5.3) | Connect flow, encrypted tokens, `pg_cron` → `/api/jobs/sync`, Haiku test detection |
| 4 — Homework help & tutor | §6.4, §8 | Threads, Guide me / Answer it, upload/paste fallback, 15-message free cap, streaming (uses `withAiGate("help")`) |
| 5 — Nudges | §6.5 | Hourly local-7am job, email + in-app bell, free day-by-day plans, opt-out |
| 6 — Premium AI | §6.5 premium, §6.6 premium | Study guides from notes, card/quiz generation, analytics (uses `withAiGate("study_guide"/"notes_generation")`) |
| 7 — Launch prep | §3, milestone 10 | Privacy/terms pages, account deletion, Google verification kit, go-live checklist, Playwright happy paths |
