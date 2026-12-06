# Google Classroom setup (owner guide)

Students can connect Google Classroom from **Settings → Classroom** (`/settings/classroom`). Until the steps below are
done, that page says Classroom isn't set up and students add tests and assignments by hand. Every value below is a
placeholder: never commit real keys or secrets.

1. **Google Cloud project.** In the [Google Cloud console](https://console.cloud.google.com/), create a project (or
   pick one), enable the **Google Classroom API** (APIs & Services → Library), and configure the **OAuth consent
   screen** with user type **External** and publishing status **Testing**.

2. **Scopes, test users and the OAuth client.**
   - On the consent screen, add the three read-only scopes the app asks for:
     - `https://www.googleapis.com/auth/classroom.courses.readonly`
     - `https://www.googleapis.com/auth/classroom.coursework.me.readonly`
     - `https://www.googleapis.com/auth/classroom.announcements.readonly`
   - Add each test student's Google account as a **test user** (at most 100 while the app is in Testing).
   - Under **Credentials**, create an **OAuth client ID** of type **Web application** with these authorized redirect
     URIs:
     - `https://<your-app>/api/google/callback`
     - `http://localhost:3000/api/google/callback` (for local development)
   - Copy the client ID and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

3. **Generate the keys.**
   - `GOOGLE_TOKEN_KEY` (encrypts the stored Google refresh tokens; base64 of exactly 32 bytes):
     `openssl rand -base64 32`
   - `CRON_SECRET` (protects the background job routes; at least 32 characters): `openssl rand -hex 32`

   Keep both secret. Changing `GOOGLE_TOKEN_KEY` later makes every stored connection unreadable, and students then
   have to reconnect.

4. **Anthropic API key (test detection).** In the [Claude Console](https://console.anthropic.com/) go to
   **API keys**, create a key, and set:
   - `ANTHROPIC_API_KEY=<your key>`
   - `CLAUDE_PARSE_MODEL=claude-haiku-5-5`
   - Optional: `AI_BACKGROUND_DAILY_BUDGET_USD` caps the app-wide daily spend on background test detection (default
     `1.00`).

   Without `ANTHROPIC_API_KEY`, Classroom still syncs classes and assignments, but announcements are not scanned for
   upcoming tests.

5. **Deploy.**
   - In Vercel (Project → Settings → Environment Variables), set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
     `GOOGLE_TOKEN_KEY`, `CRON_SECRET`, `ANTHROPIC_API_KEY`, `CLAUDE_PARSE_MODEL` and, if you want it,
     `AI_BACKGROUND_DAILY_BUDGET_USD`, then redeploy. Set all three `GOOGLE_*` values or none.
   - Apply the database migration(s) (`supabase db push`, or run the new files in `supabase/migrations/` in order).
   - Open `supabase/manual/cron.sql`, replace the `<APP_URL>` and `<CRON_SECRET>` placeholders with your values, and
     run it once in the Supabase SQL editor. Do not commit the filled-in copy.

6. **Verify.** Call the sync job by hand:

   ```sh
   curl -X POST -H "x-cron-secret: …" https://<app>/api/jobs/classroom-sync
   ```

   A JSON summary such as `{"users":0,"results":{}}` means it works. `401` means the secret doesn't match
   `CRON_SECRET`; `503` means the `GOOGLE_*` variables are not set. Then connect a test student's account from
   `/settings/classroom` and press **Sync now**.

7. **Limits to know about.**
   - School-managed Google accounts may be blocked by the school's Workspace admin. Those students see Google's error
     and can keep adding tests and assignments themselves.
   - While the consent screen is in Testing, only the (at most 100) listed test users can connect. Publishing the app
     beyond 100 users needs Google's OAuth verification (milestone 10).
   - While the consent screen is in Testing, Google expires refresh tokens 7 days after they are issued. Each test
     student's connection then stops working and they see **Reconnect** on the Classroom page (`/settings/classroom`)
     about once a week, until the app is published (and verified, if Google requires it). This is expected; reconnecting
     takes a few seconds and keeps all synced data.
