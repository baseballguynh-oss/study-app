# Handoff — read this first

Context for a new Claude session picking up the study app. Last updated 2026-12-08.

## What the app is
"Study App" (placeholder name — no business name chosen yet). Next.js 16 App Router + Supabase (auth, Postgres, Storage) + Stripe (test mode) + Claude API for homework help.
- Design spec: `docs/superpowers/specs/2026-12-03-study-app-design.md`
- Plans 1–4: `docs/superpowers/plans/`
- Leftover/deferred items: `docs/superpowers/plans/carry-forward.md`
- Setup steps: `README.md`

## Branches and PRs (none merged yet)
Merge in this order:
1. PR #3 — Plan 3 (classroom)
2. PR #4 — classroom follow-ups (`classroom-followups`)
3. PR #5 — Plan 4, homework help "Guide me" / "Answer it" (`plan-4-help`, based on `classroom-followups`)

New work should branch from `plan-4-help` (the latest code) until those are merged.

## Rules from the owner
- Never commit or push to `main`. Work on a branch; push/merge only with the owner's approval.
- The owner must never paste API keys or passwords into chat.
- Logs carry error codes only, no user content.
- Explain steps plainly and one at a time — the owner is not a developer.

## Owner's local setup (Windows)
- VS Code, terminal set to **Command Prompt** (PowerShell blocked `npm` via execution policy).
- No git installed; code came from a GitHub ZIP, at `D:\downloads\study-app-plan-4-help\study-app-plan-4-help`.
- Runs with `npm install` then `npm run dev` → http://localhost:3000.
- `.env.local` holds the Supabase/Stripe/Anthropic values (see `.env.example`).
  - `NEXT_PUBLIC_SUPABASE_URL` must be exactly `https://<project-ref>.supabase.co` (no path). A wrong value causes "Invalid path specified in request URL" on sign-up.
  - New-style keys: `sb_publishable_…` → `NEXT_PUBLIC_SUPABASE_ANON_KEY`; `sb_secret_…` → `SUPABASE_SERVICE_ROLE_KEY`.
  - Restart `npm run dev` after editing `.env.local`.
- Supabase CLI via `npx supabase`; project ref `kzszbhzonwcbrlqbvlzq`. This CLI version needs `--remote` for `db push` / `migration list`.

## Database status (possibly unfinished)
The remote DB had Plan 2 tables applied by hand, so `db push` failed with `function "set_updated_at" already exists`. The fix given to the owner (not yet confirmed as done):
```
npx supabase migration repair --status applied 20261204000001 20261204000002 --remote
npx supabase db push --remote
```
If classroom or help pages error about missing tables, this step still needs doing.

## Sign-up notes
- `/login` shows one form: **Sign in** (submit) and **Create account** (outline button). Pressing Enter signs in, not up.
- With Supabase "Confirm email" on, the user must click the emailed link. For local testing it can be turned off in Authentication → Sign In / Providers → Email.
- Supabase URL Configuration: Site URL `http://localhost:3000`, redirect `http://localhost:3000/auth/callback**`.
- Possible UI fix offered, not done: show a sign-up mode when coming from "Get started" and make "Create account" clearer.

## What's next
The owner is about to give a list of **UI polish and general fixes** — they like the current functionality and want it to look more appealing. Do these on a new branch off `plan-4-help`, check them in the running app, and keep tests passing (`npm test`, typecheck, lint, build).

Other open items:
- Verify Plan 4 with a real `ANTHROPIC_API_KEY`.
- Optional: add `supabase/config.toml` for Supabase's GitHub integration (repo has none).
- Choose a business name.
