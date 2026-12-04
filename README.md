# Study App

A study app for US high schoolers: assignments in one place, nudges before tests, and an AI study helper. Free plan, plus Premium at $9.99/month (Stripe, test mode only).

Built with Next.js 16 (App Router), Supabase (auth + Postgres) and Stripe. Emails go through Resend.

- Design spec: `docs/superpowers/specs/2026-12-03-study-app-design.md`
- Plans: `docs/superpowers/plans/` (work deferred to later plans: `docs/superpowers/plans/carry-forward.md`)

## Setup

1. `npm install`
2. `cp .env.example .env.local` and fill in every key (the blank Supabase keys in `.env.example` must be filled in; the server throws on first use if any required key is missing):
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` - Supabase project keys
   - `STRIPE_SECRET_KEY` (must be `sk_test_...`; live keys are rejected), `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID`
   - `APP_URL` - the app's public origin with **no trailing slash**, e.g. `http://localhost:3000` or `https://study.example.com` (a trailing slash is stripped, but write it without one). It is used to build every emailed link and Stripe return URL, so in a deployment it must be the real public URL.
   - `EMAIL_FROM` - sender address, e.g. `Study App <hello@example.com>`
   - `RESEND_API_KEY` - optional; without it, emails are logged to the console
3. `npm run dev` and open `http://localhost:3000`.

## Scripts

- `npm test` - unit + db tests; `npm run test:unit`, `npm run test:db` (the db suite starts a throwaway Postgres)
- `npm run typecheck`, `npm run lint`, `npm run build`

## Supabase project setup

1. Create a Supabase project (or run `supabase start` locally) and copy its URL, anon key and service-role key into `.env.local`.
2. Authentication > Providers: enable **Email** (with "Confirm email" on) and **Google** (add the Google OAuth client ID and secret).
3. Authentication > URL Configuration:
   - **Site URL**: set it to `APP_URL` (e.g. `http://localhost:3000` locally, your production URL when deployed). Supabase falls back to it when a redirect URL is not allowed.
   - **Redirect URLs**: add `<APP_URL>/auth/callback**` (e.g. `http://localhost:3000/auth/callback**` and `https://study.example.com/auth/callback**`); the trailing `**` lets the `?next=...` query string through. Add one entry per environment you use (local, preview, production).
4. Authentication > Emails > **Confirm signup** template: keep the link as `{{ .ConfirmationURL }}` (the default). Sign-up sends `emailRedirectTo: <origin>/auth/callback`, so the confirmation link goes through Supabase and lands on `/auth/callback?code=...`, which signs the student in. This PKCE flow only works when the link is opened in the same browser that signed up; a confirmation opened on another device fails and the student must sign in again (a `/auth/confirm` route with `verifyOtp` is planned, see `docs/superpowers/plans/carry-forward.md`).
5. Apply the migrations: `supabase db push`.

## Stripe (test mode)

1. In the Stripe dashboard (test mode), create a product with a recurring **$9.99 / month** price and set its id as `STRIPE_PRICE_ID`.
2. Enable the Customer Portal (Settings > Billing > Customer portal) with **cancel subscription** and **update payment method** turned on.
3. Turn on Stripe's customer emails (Settings > Business > Customer emails, and Settings > Billing > Revenue recovery; dashboard labels change from time to time). The app sends no receipts or dunning emails itself; spec §7.4 relies on Stripe sending them to the billing email (the parent's, when a parent pays):
   - **Successful payments**: on (receipts for each paid invoice).
   - **Revenue recovery > Emails**: turn on the emails for **failed payments** (and, if offered, expiring cards), and the Smart Retries schedule, so a failed renewal emails the payer a link to update the card.
4. Webhooks, local development: forward events with the Stripe CLI and copy the printed signing secret into `STRIPE_WEBHOOK_SECRET`:
   ```
   stripe listen --forward-to localhost:3000/api/stripe/webhook --events checkout.session.completed,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,invoice.paid,invoice.payment_failed
   ```
5. Webhooks, deployed app (`stripe listen` is for local only): in Developers > Webhooks (test mode), **Add endpoint**:
   - Endpoint URL: `<APP_URL>/api/stripe/webhook`, e.g. `https://study.example.com/api/stripe/webhook`.
   - Events to send: `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`.
   - Reveal the endpoint's **Signing secret** (`whsec_...`) and set it as `STRIPE_WEBHOOK_SECRET` in the deployment's environment. Each endpoint has its own secret; it is not the one `stripe listen` prints.
6. Test cards: `4242 4242 4242 4242` succeeds; `4000 0000 0000 0341` attaches fine but fails on renewal (use it to test past-due handling).

"Ask a parent to pay" emails go through Resend when `RESEND_API_KEY` is set; otherwise only the recipient and subject are logged to the console (the pay link is not printed, so set the key to test the full flow).
