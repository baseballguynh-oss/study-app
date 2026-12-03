This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Setup

1. `npm install`
2. `cp .env.example .env.local` and fill in every key:
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` - Supabase project keys
   - `STRIPE_SECRET_KEY` (must be `sk_test_...`; live keys are rejected), `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID`
   - `APP_URL` - e.g. `http://localhost:3000`
   - `EMAIL_FROM` - sender address, e.g. `Study App <hello@example.com>`
   - `RESEND_API_KEY` - optional; without it, emails are logged to the console
3. `npm run dev`

### Stripe (test mode)

1. In the Stripe dashboard (test mode), create a product with a recurring **$9.99 / month** price and set its id as `STRIPE_PRICE_ID`.
2. Enable the Customer Portal (Settings, Billing, Customer portal) with **cancel subscription** and **update payment method** turned on.
3. Forward webhooks locally and copy the printed signing secret into `STRIPE_WEBHOOK_SECRET`:
   ```
   stripe listen --forward-to localhost:3000/api/stripe/webhook --events checkout.session.completed,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,invoice.paid,invoice.payment_failed
   ```
4. Test cards: `4242 4242 4242 4242` succeeds; `4000 0000 0000 0341` attaches fine but fails on renewal (use it to test past-due handling).

"Ask a parent to pay" emails go through Resend when `RESEND_API_KEY` is set; otherwise only the recipient and subject are logged to the console (the pay link is not printed, so set the key to test the full flow).

## Scripts

- `npm test` - unit + db tests; `npm run test:unit`, `npm run test:db`
- `npm run typecheck`, `npm run lint`

## Supabase project setup

1. Create a Supabase project (or run `supabase start` locally) and copy its URL, anon key and service-role key into `.env.local`.
2. Authentication > Providers: enable **Email** and **Google** (add the Google OAuth client ID and secret).
3. Authentication > URL Configuration: add `<APP_URL>/auth/callback` (e.g. `http://localhost:3000/auth/callback`) to the redirect URLs.
4. Apply the migrations: `supabase db push`.
