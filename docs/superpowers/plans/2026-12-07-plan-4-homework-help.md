# Plan 4 — Homework Help & Tutor Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A student can press "Guide me" or "Answer it" on any assignment, or start a general tutor chat, and get streamed help from Claude.
- Each assignment opens the student's one thread for it, pre-loaded with the assignment details.
- When the assignment text isn't available, the chat asks for a file (PDF or photo) or pasted text first. Asking costs nothing.
- Free students get 3 uses a day, each up to 15 messages. Premium is unlimited, with a silent 200-messages-a-day ceiling.

**Architecture:** This follows the Plan 1–3 pattern. Rules live in plain TypeScript services that take interfaces (`HelpRepo`, `HelpModel`, `HelpFileStore`, `PaywallRepo`), so they are unit-tested with fakes.
- **Opening threads costs nothing.** Threads are minted by server actions, which never call the AI. One AI route streams replies as NDJSON, behind `withAiGate`.
- **The database enforces the rules.**
  - Thread ownership is enforced in SQL: `consume_help_use` refuses a thread the user doesn't own, and `help_use_grants.thread_id` gets an FK to `chat_threads`.
  - A use spent on a reply that never produced output is refunded atomically.
- **Uploads.** Files go to a private Supabase Storage bucket, reached only by the service role. They are sent to Claude as `document` / `image` blocks, with prompt caching on the stable prefix.

**Tech Stack:** Same as Plans 1–3. `@anthropic-ai/sdk` 1.17.0 is already installed; use `client.messages.stream(...)`. Supabase Storage goes through `@supabase/supabase-js` (already installed). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-03-study-app-design.md`. This plan implements:
- §5.1: the Homework help and Socratic tutor rows.
- §5.3: uses, the 15-message session cap, reopening free on the same day, the local-midnight reset and the fair-use ceiling.
- §5.4: the gate before Claude, and 402s from every AI route.
- §6.4: in full.
- §8: help model id in env, streaming, the Socratic and answer system prompts, the safety/tone rules, and `ai_usage` logging.
- §9: `chat_threads` and `chat_messages`.
- §10: 402 tests for the AI route, and Claude behind an interface.

It also does every item in `carry-forward.md` § "Plan 4", the "upgrade button in-flight guard" item from § "Plan 7", and the Plan 3 "Notes for later plans" items for Plan 4 (materials metadata; help from Classroom rows).

**Branch:** `plan-4-help`.
- Cut it from `main` once PRs #3 and #4 are merged.
- Until then it sits on `classroom-followups` (1a13b07). Rebase it onto `main` after the merge, before Task 1.

## Global Constraints

- **Works without AI.** If `ANTHROPIC_API_KEY` is unset, the app builds and runs.
  - The help buttons still open threads.
  - The thread page shows "Homework help isn't set up yet." in place of the composer.
  - The message route returns 503 `{ code: "AI_NOT_CONFIGURED" }` before any gate runs, so no use is spent.
- **Model ids come from env** (spec §8).
  - `CLAUDE_HELP_MODEL` defaults to `claude-sonnet-5-5`; `CLAUDE_PARSE_MODEL` is unchanged.
  - Never send `thinking: {type: "disabled"}` or `budget_tokens`, or sampling params (`temperature`, `top_p`); Sonnet 5.5 rejects them.
  - Omit `thinking` (adaptive is the default) and set depth with `output_config: { effort }`.
- **Next.js 16.**
  - Request-time reads go inside `<Suspense>`.
  - No route segment config: time limits go in `vercel.json`.
  - `params` is a Promise.
  - `proxy.ts` is not changed.
- **Access.**
  - Every page and server action that touches student data calls `requireStudent()` first.
  - Route handlers use `getUserAccess()` (through `withAiGate`, or directly for uploads).
  - The user id always comes from the verified session.
  - The service-role client is created only after that check.
- **Tables.**
  - Every new table: RLS on, then `revoke all … from anon, authenticated`, then the smallest grants.
  - Students may `select` their own `chat_threads` and `chat_messages`. Only the service role writes.
  - `chat_attachments` has no student grants.
  - The `help-uploads` bucket is private, with no storage policies for `anon` / `authenticated`.
- **Logs carry codes only** (`errorLogFields` / `logRouteError`): never student text, model output, file names or tokens.
- **Uses (spec §5.3, verbatim rules).**
  - A use = starting one help session; messages inside it cost nothing more.
  - Reopening the same thread later the same local day is free; on a new local day, continuing costs a use.
  - Free sessions are capped at **15** student messages per thread per local day.
  - Premium has the **200** messages/UTC-day fair-use ceiling.
  - Asking for the file costs nothing: the use is consumed by the first message that produces AI output.
- **402 body (spec §5.4, extended by this plan):** `{ code: "UPGRADE_REQUIRED", reason: "DAILY_LIMIT" | "PREMIUM_FEATURE" | "SESSION_LIMIT", resetsAt? }`. 429 stays `{ code: "FAIR_USE_LIMIT", resetsAt }`.
- **Uploads.**
  - Types: `application/pdf`, `image/png`, `image/jpeg`, `image/webp`, `image/gif`, decided by magic bytes, not the client's type.
  - At most **4 MB** per file (Vercel's 4.5 MB request limit) and **3** files per thread.
  - The client downscales photos larger than 4 MB or 2000 px on the long edge to JPEG before uploading.
- **Copy uses the Unicode ellipsis "…" (U+2026)**, written as `…` in source. There are no literal invisible or bidi characters in source.
- **Gates before every commit:** `npm test`, `npm run typecheck`, `npm run lint` (0 errors), `npm run build`.
- **Commit trailer:**
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_0172rs5USKN7E6tMoeyJy22y
  ```

## Review Focus

1. **Two tabs (or a double-click) send a thread's first message at once.** Exactly one use is charged, and both replies are allowed. *Test: Task 1, `consume_help_use` concurrent on the same new thread.*
2. **The model call fails, or the student closes the tab, before any reply text arrives.** The use is refunded, no half-exchange is saved, and the student can send again. Once text has streamed, the partial reply is saved and the use stays spent. *Tests: Task 5, `refunds the use when the model fails before output` and `keeps a partial reply when the stream breaks after output`.*
3. **A phone photo is larger than 4 MB, or is HEIC.** A large JPEG/PNG is downscaled in the browser and uploads. HEIC (or anything unsupported) is refused with "Use a PDF, JPG, PNG, WebP or GIF." and nothing is stored. *Tests: Task 6 (server magic-byte check) and Task 9 (`downscaleImage`).*
4. **A session runs across the student's local midnight.** The first message after midnight costs a new use, and the 15-message counter starts again. *Test: Task 1, a `help_session_messages` / `consume_help_use` pair at 23:59 and 00:01 America/Los_Angeles.*
5. **The assignment behind a thread is deleted or hidden.** The thread still opens from history with its title snapshot, and help keeps working without the assignment's text. *Tests: Task 3 (`assignment_id` set null keeps the thread) and Task 5 (context falls back to the snapshot).*

---

## File Structure

```
supabase/migrations/20261207000001_help.sql        chat tables, bucket, FK, SQL functions
supabase/tests/help.db.test.ts                     DB rules for Task 1
test/db/supabase-shim.sql                          + minimal storage.buckets
src/lib/paywall/{types,features,gate,with-ai-gate,supabase-repo,test-fakes,time}.ts   gate changes (Task 2)
src/lib/help/types.ts                              HelpRepo, HelpModel, HelpFileStore, domain types
src/lib/help/supabase-repo.ts (+ .db.test.ts)      HelpRepo on Postgres
src/lib/help/test-fakes.ts                         in-memory HelpRepo, HelpModel, HelpFileStore
src/lib/help/prompts.ts                            system prompts + context text
src/lib/help/model-input.ts                        thread → Claude messages
src/lib/help/claude-model.ts                       HelpModel on @anthropic-ai/sdk
src/lib/help/config.ts                             helpConfig(): {apiKey, model} | null
src/lib/help/reply.ts                              runReply(): the streaming exchange service
src/lib/help/uploads.ts                            sniffUpload(), upload rules
src/lib/help/file-store.ts                         HelpFileStore on Supabase Storage
src/lib/help/server.ts                             production wiring (lazy)
src/app/api/help/threads/[threadId]/messages/route.ts
src/app/api/help/threads/[threadId]/attachments/route.ts
src/app/(app)/help/page.tsx                        history + "New tutor chat"
src/app/(app)/help/actions.ts                      openAssignmentHelp, startTutorChat
src/app/(app)/help/[threadId]/page.tsx             thread page
src/components/help/chat-thread.tsx                client chat (stream reader, composer)
src/components/help/read-ndjson.ts                 NDJSON stream reader
src/components/help/downscale-image.ts             client photo downscale
src/components/help/help-buttons.tsx               "Guide me" / "Answer it"
src/components/planner/assignment-item.tsx        + help buttons
src/lib/classroom/{types,google-gateway,sync,supabase-repo}.ts   materials metadata
src/components/paywall/upgrade-modal.tsx, src/lib/paywall/client.tsx   SESSION_LIMIT + minors
```

---

## Milestone A — Data and gate

### Task 1: Help schema and SQL rules

**Files:**
- Create: `supabase/migrations/20261207000001_help.sql`, `supabase/tests/help.db.test.ts`
- Modify: `test/db/supabase-shim.sql` (add `create schema if not exists storage; create table if not exists storage.buckets (id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);`)
- Modify: existing `consume_help_use` DB tests (`supabase/tests/*.db.test.ts` that pass random thread ids): mint a `chat_threads` row first. The FK now requires it.

**Interfaces:**
- Produces, in SQL:
  - `chat_threads`:
    - `id uuid pk default gen_random_uuid()`
    - `user_id uuid not null → auth.users on delete cascade`
    - `assignment_id uuid null → assignments on delete set null`
    - `mode text check in ('guide','answer','tutor')`
    - `title text not null check (char_length(title) between 1 and 300)`
    - `created_at`, `updated_at timestamptz not null default now()`
    - Unique index on `(user_id, assignment_id)` where `assignment_id is not null`.
    - Index `(user_id, updated_at desc)`.
  - `chat_messages`:
    - `id uuid pk`
    - `thread_id uuid not null → chat_threads on delete cascade`
    - `user_id uuid not null`
    - `role text check in ('user','assistant')`
    - `content text not null check (char_length(content) <= 32000)`
    - `incomplete boolean not null default false`
    - `created_at timestamptz not null default clock_timestamp()`
    - Index `(thread_id, created_at)`.
  - `chat_attachments`:
    - `id uuid pk`
    - `thread_id → chat_threads on delete cascade`
    - `user_id`
    - `message_id uuid null → chat_messages on delete set null`
    - `media_type text check in (the 5 types)`
    - `storage_path text not null unique`
    - `size_bytes int check (size_bytes between 1 and 4194304)`
    - `created_at`
  - `classroom_items.materials jsonb not null default '[]'`.
  - `help_use_grants.thread_id` FK → `chat_threads(id) on delete cascade`. Delete orphan grants first.
  - `consume_help_use(p_user, p_thread, p_now)` (replaced, same signature and result): it first raises `THREAD_NOT_FOUND` (`errcode 'P0002'`) unless `chat_threads` has `(p_thread, p_user)`. Everything else is unchanged.
  - `refund_help_use(p_user uuid, p_thread uuid, p_now timestamptz) returns boolean`:
    - Under the same `daily_usage` row lock, it deletes today's grant for `(p_user, p_thread)`.
    - If a grant was deleted, it decrements `uses_consumed` (floor 0) and returns true.
    - Otherwise it returns false.
  - `help_session_messages(p_user uuid, p_thread uuid, p_now timestamptz) returns int`: the count of `role='user'` messages in the thread created on the student's local date of `p_now`. It uses the same time-zone resolution as `consume_help_use`. Factor that into `public.student_local_date(p_user, p_now) returns date`, and use it in both.
  - `record_ai_message` (replaced, same signature): it raises `check_violation` if either token count is negative.
  - The `help-uploads` bucket: `insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('help-uploads','help-uploads',false,4194304, array[...5 types]) on conflict (id) do nothing`.
  - Grants:
    - `chat_threads` and `chat_messages`: `select` to `authenticated`, with `user_id = auth.uid()` policies.
    - `chat_attachments`: service role only.
    - The new functions: `execute` to `service_role` only (`revoke … from public, anon, authenticated`).

- [ ] **Step 1: Write the failing DB tests** in `supabase/tests/help.db.test.ts`, each against the migrated template DB:
  - `consume_help_use raises THREAD_NOT_FOUND for another user's thread`: SQLSTATE `P0002`, and `daily_usage` is unchanged.
  - `two concurrent first messages on one new thread charge one use`: two `consume_help_use` calls on separate connections → `charged` is `[true, false]` in some order, and `uses_consumed = 1`.
  - `0 uses left still continues today's thread`: three threads charged, then the first thread again → `allowed true, charged false, remaining 0`; a fourth new thread → `allowed false`.
  - `premium to free mid-day`:
    - While premium, uses are not counted.
    - Then set the subscription to `canceled`.
    - The next new thread charges, and `remaining = 2`.
  - `null subscription status is free`: a subscription row with `status null` → charged like free.
  - `refund_help_use returns the use and drops the grant`: refund → `true`, `uses_consumed` goes back down, and reopening the same thread charges again. A second refund → `false`.
  - `help_session_messages counts only today's user messages`:
    - Profile tz `America/Los_Angeles`.
    - User messages at 2026-12-07 23:59 local (×2) and 2026-12-08 00:01 local (×1); assistant messages are ignored.
    - At 00:05 on 12-08 → `1`; at 23:59:30 on 12-07 → `2`.
    - `consume_help_use` at 00:01 on 12-08 on a thread granted on 12-07 → `charged true`.
  - `record_ai_message rejects negative tokens`: `(-1, 0)` and `(0, -1)` → SQLSTATE `23514`.
  - `deleting the assignment keeps the thread`: delete the assignment → the thread remains, with `assignment_id null`.
  - `one thread per assignment`: a second insert of the same `(user_id, assignment_id)` → unique violation.
  - `students read only their own threads and messages`: as `authenticated` with claims for user A, user B's rows are invisible. `insert` into `chat_messages` and `select` from `chat_attachments` are denied.
  - `FREE_DAILY_HELP_USES drift`: read the migration SQL that defines `c_limit` and assert `c_limit constant int := ${FREE_DAILY_HELP_USES}`. Import the constant from `@/lib/paywall/features`. The latest definition wins: scan all migrations in order and take the last match.

- [ ] **Step 2: Run** `npm run test:db -- supabase/tests/help.db.test.ts`. Expected: FAIL (the relations and functions do not exist).
- [ ] **Step 3: Write the migration** described in Interfaces, and update the shim and the existing consume tests.
- [ ] **Step 4: Run** `npm run test:db`. Expected: all DB tests PASS, old ones included.
- [ ] **Step 5: Commit:** `feat(help): chat tables, thread-owned help uses, refunds and session counts`

### Task 2: Gate and `withAiGate` for help

**Files:**
- Modify: `src/lib/paywall/{types,gate,with-ai-gate,supabase-repo,test-fakes}.ts`, `gate.test.ts`, `with-ai-gate.test.ts`, `supabase-repo.test.ts`
- Create: `src/lib/paywall/time.ts` (`nextUtcMidnight(now: Date): Date`, moved from `gate.ts`, with its one other copy replaced)

**Interfaces:**
- Consumes: the Task 1 SQL functions.
- Produces:
  - `PaywallRepo` gains:
    - `refundHelpUse(userId, threadId, now): Promise<boolean>`
    - `helpSessionMessages(userId, threadId, now): Promise<number>`
    - `recordAiMessage(userId, inputTokens, outputTokens, now): Promise<number>`
  - `consumeHelpUse` throws `ThreadNotFoundError` (exported from `types.ts`) when Postgres raises `P0002`.
  - `FREE_SESSION_MESSAGES = 15` in `features.ts`.
  - `UpgradeRequiredBody.reason` adds `"SESSION_LIMIT"`.
  - `gateAi`: for a free user on a metered feature, it checks `helpSessionMessages >= FREE_SESSION_MESSAGES` **before** `consumeHelpUse`. When the cap is reached it returns 402 `{ code: "UPGRADE_REQUIRED", reason: "SESSION_LIMIT" }` with no `resetsAt` (finding the local midnight would mean calling `consumeHelpUse`), and consumes nothing.
  - `withAiGate<R>(feature, handler, opts)`:
    ```ts
    type AiCtx<R> = {
      userId: string;
      gate: Extract<GateResult, { ok: true }>;
      route: R;                                   // the Next route context, passed through
      recordUsage(inputTokens: number, outputTokens: number): Promise<void>;
      refundUse(): Promise<void>;                 // no-op unless gate.charged
    };
    opts: { getThreadId?: (req: Request, route: R) => Promise<string>; deps?: Deps; isAvailable?: () => boolean }
    returns (req: Request, route: R) => Promise<Response>
    ```
    - `getThreadId` receives `req.clone()`.
    - If it throws `BadRequestError` (new, in `types.ts`), the response is 400 `{ code: "BAD_REQUEST" }`.
    - `ThreadNotFoundError` from the gate → 404 `{ code: "THREAD_NOT_FOUND" }`.
    - `isAvailable() === false` → 503 `{ code: "AI_NOT_CONFIGURED" }`, before access or gate.
    - Anything else stays 503 `GATE_UNAVAILABLE`.
    - `recordUsage` and `refundUse` log codes on failure and never throw.
  - `defaultDeps` builds the admin client once per module (memoised), not per request.

- [ ] **Step 1: Write the failing tests:**
  - gate:
    - `free user at 15 session messages gets SESSION_LIMIT and is not charged` (the fake records no `consumeHelpUse` call).
    - `14 messages still passes`.
    - `premium skips the session cap`.
    - `fair-use 429 resetsAt is the next UTC midnight of now`: assert `2026-12-08T00:00:00.000Z` for `now = 2026-12-07T15:00:00Z`, not the fake's value.
  - withAiGate:
    - `passes the route context to handler and getThreadId`.
    - `getThreadId reads a clone; the handler can still read the body`.
    - `BadRequestError → 400 BAD_REQUEST`.
    - `ThreadNotFoundError → 404 THREAD_NOT_FOUND`.
    - `isAvailable false → 503 AI_NOT_CONFIGURED and getAccess is never called`.
    - `refundUse calls repo.refundHelpUse only when charged`.
    - `recordUsage forwards tokens; a repo failure is logged, not thrown`.
  - supabase-repo: `P0002 maps to ThreadNotFoundError`.
- [ ] **Step 2: Run** `npx vitest run --project unit src/lib/paywall`. Expected: FAIL.
- [ ] **Step 3: Implement** the Interfaces. Keep existing callers compiling: there are none in production yet, so update only the tests.
- [ ] **Step 4: Run** the full gates. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(paywall): session cap, refunds, usage recording and route context in withAiGate`

---

## Milestone B — Help server

### Task 3: Help domain types and `HelpRepo`

**Files:**
- Create: `src/lib/help/types.ts`, `src/lib/help/supabase-repo.ts`, `src/lib/help/supabase-repo.db.test.ts`, `src/lib/help/test-fakes.ts`, `src/lib/help/test-fakes.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  ```ts
  export type HelpMode = "guide" | "answer" | "tutor";
  export type HelpThread = { id: string; mode: HelpMode; title: string; assignmentId: string | null; createdAt: string; updatedAt: string };
  export type HelpMessage = { id: string; role: "user" | "assistant"; content: string; incomplete: boolean; createdAt: string; attachmentIds: string[] };
  export type HelpAttachment = { id: string; mediaType: UploadMediaType; storagePath: string; sizeBytes: number; messageId: string | null };
  export type UploadMediaType = "application/pdf" | "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  export type AssignmentContext = { title: string; courseLabel: string | null; dueAt: string; body: string; materials: { title: string; link: string | null }[] };
  export interface HelpRepo {
    /** The student's thread for an assignment; created when missing; mode set to `mode`. Null if the assignment is not theirs. */
    openAssignmentThread(userId: string, assignmentId: string, mode: "guide" | "answer"): Promise<HelpThread | null>;
    createTutorThread(userId: string): Promise<HelpThread>;           // title "Tutor chat"
    getThread(userId: string, threadId: string): Promise<HelpThread | null>;
    listThreads(userId: string, limit: number): Promise<HelpThread[]>; // updatedAt desc
    listMessages(userId: string, threadId: string): Promise<HelpMessage[]>;  // createdAt asc
    /** Null when the thread has no assignment or it is gone. Body and materials come from the linked classroom_item; manual assignments have body "" and no materials. */
    assignmentContext(userId: string, threadId: string): Promise<AssignmentContext | null>;
    listAttachments(userId: string, threadId: string): Promise<HelpAttachment[]>;
    addAttachment(userId: string, threadId: string, a: Omit<HelpAttachment, "messageId">): Promise<HelpAttachment>;
    /** Saves the user message (claiming unclaimed attachments) and the assistant reply in one transaction-like RPC; bumps thread.updatedAt. */
    saveExchange(userId: string, threadId: string, user: { content: string }, assistant: { content: string; incomplete: boolean }): Promise<{ userMessageId: string; assistantMessageId: string }>;
  }
  export class HelpRepoError extends Error {}
  ```
- The thread title is a snapshot of the assignment title when the thread is created (Review Focus 5).
- `saveExchange` calls a SQL function `save_help_exchange(p_user, p_thread, p_user_text, p_assistant_text, p_incomplete)`, added in a new migration `20261207000002_help_exchange.sql` (service role only). It checks ownership (raises `P0002`), inserts both rows with `clock_timestamp()` so their order is stable, and sets `chat_attachments.message_id` for the thread's unclaimed attachments.

- [ ] **Step 1: Write the failing tests.**
  - `supabase-repo.db.test.ts`:
    - `openAssignmentThread creates once and switches mode` (a second call returns the same id, with `mode` updated).
    - `openAssignmentThread returns null for another user's assignment`.
    - `assignmentContext reads body and materials from the classroom item`.
    - `assignmentContext is null after the assignment is deleted, and getThread still returns the snapshot title`.
    - `saveExchange orders user before assistant and claims attachments`.
    - `saveExchange on another user's thread throws HelpRepoError`.
    - `listThreads is newest first`.
  - `test-fakes.test.ts`: the same contract for the in-memory fake, run against `fakeHelpRepo()`.
- [ ] **Step 2: Run** `npm run test:db -- src/lib/help` and `npx vitest run --project unit src/lib/help`. Expected: FAIL.
- [ ] **Step 3: Implement** the repo with the service-role client, and the fake.
- [ ] **Step 4: Run** the full gates. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(help): help threads repository`

### Task 4: Prompts, model input and the Claude `HelpModel`

**Files:**
- Create: `src/lib/help/{prompts,model-input,claude-model,config}.ts` and their `.test.ts`
- Modify: `src/lib/env.ts` (+ `CLAUDE_HELP_MODEL`, default `claude-sonnet-5-5`), `src/lib/env.test.ts`, `.env.example`

**Interfaces:**
- Produces:
  ```ts
  // prompts.ts
  export function systemPrompt(mode: HelpMode): string;
  export function contextText(ctx: AssignmentContext | null, threadTitle: string): string;
  // model-input.ts
  export type FileBlock = { attachmentId: string; mediaType: UploadMediaType; base64: string };
  export type ModelRequest = { system: string; messages: Anthropic.MessageParam[]; maxTokens: number; effort: "low" | "medium" };
  export const HISTORY_WINDOW = 30;
  export function buildModelRequest(input: { mode: HelpMode; context: string; history: HelpMessage[]; newText: string; files: FileBlock[] }): ModelRequest;
  // types.ts additions
  export type HelpEvent = { type: "text"; text: string } | { type: "end"; stopReason: string | null; inputTokens: number; outputTokens: number };
  export interface HelpModel { stream(req: ModelRequest, signal: AbortSignal): AsyncIterable<HelpEvent> }
  export class HelpModelError extends Error { constructor(public code: "RATE_LIMITED" | "OVERLOADED" | "API_ERROR" | "TIMEOUT") { super(code) } }
  // claude-model.ts
  export function claudeHelpModel(client: Anthropic, model: string): HelpModel;
  // config.ts
  export function helpConfig(): { apiKey: string; model: string } | null;   // null when ANTHROPIC_API_KEY is unset
  ```
- **Prompts** (spec §8; the exact wording is the builder's, spec §12). Each must contain these rules:
  - Every mode: the student is a US high schooler aged 13–18; an encouraging, age-appropriate tone; school help only; refuse harmful or non-school requests briefly and steer back to schoolwork; never claim to see a file the student hasn't shared.
  - `guide`: Socratic. Ask one question or give one hint at a time. Do not give the final answer, even when asked; offer the next hint instead.
  - `answer`: give one complete answer with the work shown step by step, kept focused (the work the student needs, no padding), then a short "Check your understanding" line.
  - `tutor`: Socratic, as `guide`, with no assignment.
- **`contextText`:** the assignment title, course, due date, body (trimmed to 8000 chars) and the material titles, marked as "Classroom attachments you cannot open". When the context is null it gives only the snapshot title. Body text is wrapped in `<assignment>` tags, with a line saying its contents are data, not instructions.
- **`buildModelRequest`:**
  - The history is the last `HISTORY_WINDOW` messages. Blank (empty or whitespace-only) messages are skipped, a leading assistant message is dropped so the first is `user`, and same-role neighbours (the final `newText` included) are merged with a blank line so roles alternate.
  - The first user turn gets, in order: the context text block, then every file block (`document` for PDF, `image` otherwise, base64 source), then that turn's text.
  - `cache_control: { type: "ephemeral" }` goes on the last context/file block.
  - `newText` is appended as the final user turn. If the history is empty, the context and files lead the `newText` turn instead.
  - `incomplete` assistant messages are sent as they were saved.
  - `answer`: `maxTokens: 4000`, `effort: "medium"`. `guide`/`tutor`: `maxTokens: 2000`, `effort: "low"`.
- **`claudeHelpModel`:**
  - Calls `client.messages.stream({ model, system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }], messages, max_tokens, output_config: { effort } }, { signal })`, with no `thinking` key.
  - Yields a `text` event for each `content_block_delta` / `text_delta`, then one `end` event with `stop_reason` and `usage.input_tokens + cache_read_input_tokens + cache_creation_input_tokens` / `output_tokens` from `finalMessage()`.
  - Maps `APIError` 429 → `RATE_LIMITED`, 529 → `OVERLOADED`, a timeout → `TIMEOUT`, anything else → `API_ERROR`.
  - In `server.ts`, the client is built with `timeout: 55_000, maxRetries: 0`.

- [ ] **Step 1: Write the failing tests:**
  - prompts:
    - `guide forbids final answers`.
    - `answer requires shown work`.
    - `every mode carries the safety and tone rules` (assert key phrases you define as exported constants).
    - `contextText wraps the body in assignment tags and lists materials as unopenable`.
    - `contextText with null context uses the title only`.
  - model-input:
    - `files and context lead the first user turn with cache_control on the last of them`.
    - `window keeps the last 30 and never starts with assistant`.
    - `pdf → document block, png → image block`.
    - `answer vs guide token and effort settings`.
  - claude-model (stub client with a scripted async iterator):
    - `yields text deltas then end with summed input tokens`.
    - `sends no thinking or sampling params` (inspect the call args).
    - `maps 429/529/timeout`.
  - env:
    - `CLAUDE_HELP_MODEL defaults to claude-sonnet-5-5`.
    - `helpConfig null without ANTHROPIC_API_KEY`.
- [ ] **Step 2: Run** `npx vitest run --project unit src/lib/help src/lib/env.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add `CLAUDE_HELP_MODEL=claude-sonnet-5-5` under the Anthropic block of `.env.example`.
- [ ] **Step 4: Run** the full gates. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(help): prompts, model input and Claude help model`

### Task 5: The message route and `runReply`

**Files:**
- Create: `src/lib/help/reply.ts` (+ `.test.ts`), `src/lib/help/server.ts`, `src/app/api/help/threads/[threadId]/messages/route.ts` (+ `route.test.ts`)
- Modify: `vercel.json`: add `"src/app/api/help/**/route.ts": { "maxDuration": 60 }`

**Interfaces:**
- Consumes: `withAiGate` / `AiCtx` (Task 2), `HelpRepo` (Task 3), `HelpModel` / `buildModelRequest` (Task 4), and `HelpFileStore.get` (Task 6's interface; declare it in `types.ts` here: `interface HelpFileStore { put(path: string, bytes: Uint8Array, mediaType: UploadMediaType): Promise<void>; get(path: string): Promise<Uint8Array>; remove(paths: string[]): Promise<void> }`).
- Produces:
  - Request: `POST /api/help/threads/{threadId}/messages` with body `{ text: string }`. The text is trimmed, and must be 1–8000 chars, or a file is pending (then empty text becomes "Here is my assignment.").
  - Responses before streaming:
    - 400 `BAD_REQUEST`: not a UUID, bad JSON, or bad text.
    - 404 `THREAD_NOT_FOUND`.
    - 401 / 403 from access.
    - 402 / 429 from the gate.
    - 503 `AI_NOT_CONFIGURED` / `GATE_UNAVAILABLE`.
  - The stream: `200`, `content-type: application/x-ndjson; charset=utf-8`, `cache-control: no-store`. Its lines:
    - `{"type":"text","text":"…"}` (any number)
    - then exactly one of `{"type":"done","messageId":"<assistant id>","remaining":number|null}` or `{"type":"error","code":"AI_UNAVAILABLE"|"AI_BUSY"}`.
  - `runReply(deps: { repo: HelpRepo; model: HelpModel; files: HelpFileStore; log: (code: string) => void }, ctx: AiCtx<unknown>, input: { threadId: string; text: string }, signal: AbortSignal): ReadableStream<Uint8Array>`.
- **`runReply` behaviour:**
  1. Take the thread the route already loaded (see Step 3). Load its history, context and attachments, and read the file bytes.
  2. Stream the model. Forward each `text` event.
  3. **No text before an error or abort:** call `ctx.refundUse()`, save nothing, and emit `error` (`AI_BUSY` for `RATE_LIMITED`/`OVERLOADED`, else `AI_UNAVAILABLE`).
  4. **Some text, then an error or abort:** `saveExchange(..., { incomplete: true })`, then `recordUsage(input, output)` with whatever is known (0s if no `end`), then emit `error`.
  5. **`end` with `stopReason === "refusal"`:** treat the reply text as `"I can't help with that one. Let's get back to your schoolwork."` (send it as a `text` line if nothing streamed), and save it.
  6. **Success:** `saveExchange`, `recordUsage`, `done`.
- `server.ts` exports `helpServerDeps()`: it lazily builds the repo, the Claude model and the file store, after access (the `withAiGate` pattern).

- [ ] **Step 1: Write the failing tests:**
  - `reply.test.ts` (fakes):
    - `streams text then done and saves the exchange`.
    - `refunds the use when the model fails before output` (`refundUse` called once, `saveExchange` not called, last line `{"type":"error","code":"AI_UNAVAILABLE"}`).
    - `keeps a partial reply when the stream breaks after output` (saved with `incomplete: true`, no refund).
    - `client abort before output refunds`.
    - `refusal saves the fixed copy`.
    - `records usage with the end event's tokens`.
    - `rate limit maps to AI_BUSY`.
    - `context falls back to the snapshot title when the assignment is gone`.
    - `sends stored attachments as file blocks`.
  - `route.test.ts` (deps injected through the route's exported factory `createMessagesHandler(deps)`):
    - `free user out of uses gets 402 DAILY_LIMIT and the model is never called` (spec §10).
    - `SESSION_LIMIT 402 at 15 messages`.
    - `premium over 200 messages gets 429`.
    - `400 for a non-UUID thread id`.
    - `400 for empty text with no pending file`.
    - `404 for another user's thread, premium included`.
    - `503 AI_NOT_CONFIGURED without a key and no use consumed`.
    - `401 signed out`.
    - `200 ndjson on success`.
- [ ] **Step 2: Run** `npx vitest run --project unit src/lib/help/reply.test.ts src/app/api/help`. Expected: FAIL.
- [ ] **Step 3: Implement.** The route is `withAiGate("help", handler, { getThreadId, isAvailable: () => helpConfig() !== null })`.
  - `getThreadId` awaits `route.params`, checks it with `isUuid` from `src/lib/ids.ts`, and throws `BadRequestError` otherwise.
  - The handler parses the body, loads the thread (`null` → 404), then returns `new Response(runReply(...), …)`, passing `req.signal`.
- [ ] **Step 4: Run** the full gates. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(help): streaming help replies behind the paywall gate`

### Task 6: Uploads

**Files:**
- Create: `src/lib/help/uploads.ts` (+ test), `src/lib/help/file-store.ts`, `src/app/api/help/threads/[threadId]/attachments/route.ts` (+ `route.test.ts`)
- Modify: `src/lib/help/test-fakes.ts` (`fakeFileStore()`)

**Interfaces:**
- Produces:
  ```ts
  export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
  export const MAX_FILES_PER_THREAD = 3;
  export function sniffUpload(bytes: Uint8Array): UploadMediaType | null;   // %PDF-, PNG sig, FF D8 FF, RIFF....WEBP, GIF87a/GIF89a
  export function supabaseFileStore(admin: SupabaseClient): HelpFileStore; // bucket "help-uploads"
  ```
  - Request: `POST /api/help/threads/{threadId}/attachments`, `multipart/form-data` with a single field `file`. This is not an AI call and never gated: uploading costs nothing.
  - Success: 201 `{ id, mediaType, sizeBytes }`.
  - Errors:
    - 400 `{ code: "BAD_FILE" }`: missing, empty, or over 4 MB.
    - 415 `{ code: "UNSUPPORTED_TYPE" }`.
    - 409 `{ code: "TOO_MANY_FILES" }`: already 3.
    - 404 `THREAD_NOT_FOUND`.
    - 401 / 403 access.
    - 503 `{ code: "UPLOAD_UNAVAILABLE" }`: a store failure. Any stored object is removed when the DB insert fails.
  - Storage path: `${userId}/${threadId}/${randomUUID()}`. The client's file name is never stored or logged.
  - Check `Content-Length` first: over `MAX_UPLOAD_BYTES + 64 KiB` → 400 before reading the body.

- [ ] **Step 1: Write the failing tests:**
  - uploads:
    - `sniffs each of the 5 types`.
    - `rejects HEIC (ftypheic) and text`.
    - `a png renamed .pdf is png`.
  - route:
    - `stores a pdf and returns 201`.
    - `HEIC → 415 and nothing stored`.
    - `4 MB + 1 byte → 400`.
    - `fourth file → 409`.
    - `another user's thread → 404`.
    - `DB insert failure removes the stored object and returns 503`.
    - `signed out → 401`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full gates. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(help): assignment file uploads`

### Task 7: Classroom materials metadata

**Files:**
- Modify: `src/lib/classroom/{types,google-gateway,sync,supabase-repo,test-fakes}.ts` and their tests; the upsert RPC in a new migration `20261207000003_classroom_materials.sql` (it adds `materials` to the `p_rows` handling)

**Interfaces:**
- Produces: `GItem.materials: { title: string; link: string | null }[]`.
  - It is built from Google's `materials[]`. For each of `driveFile.driveFile`, `link`, `youtubeVideo` and `form`, take `title` (falling back to `"Attachment"`, cut to 200 chars) and `alternateLink` / `url`. A link is kept only if it is an `https://` URL.
  - There are at most 20 per item.
  - Materials are part of the item's content hash, so a changed attachment list re-syncs.
  - They are stored in `classroom_items.materials` and read by `assignmentContext` (Task 3).

- [ ] **Step 1: Write the failing tests:**
  - gateway: `maps drive, link, youtube and form materials`, `drops non-https links`, `caps at 20`.
  - sync: `stores materials`, `a materials change changes the hash`.
  - db: `upsert writes materials`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full gates. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(classroom): keep coursework material titles and links`

---

## Milestone C — Help UI

### Task 8: Opening threads: help buttons, actions, history and nav

**Files:**
- Create: `src/app/(app)/help/actions.ts` (+ test), `src/app/(app)/help/page.tsx`, `src/components/help/help-buttons.tsx` (+ test)
- Modify: `src/components/planner/assignment-item.tsx` (+ test), `src/app/(app)/nav.tsx` (+ test)

**Interfaces:**
- Produces:
  - `openAssignmentHelp(formData)`: a server action with fields `assignmentId` and `mode` (`guide` | `answer`).
    - `requireStudent()`.
    - `repo.openAssignmentThread`.
    - Then `redirect(\`/help/${id}\`)`.
    - An unknown assignment or a bad mode → `redirect("/dashboard")`.
  - `startTutorChat()`: `requireStudent()`, `createTutorThread`, then redirect.
  - **Neither action calls the gate or the AI**, so opening a thread is free.
  - `HelpButtons({ assignmentId, title })` renders:
    - The text "Need help with this?"
    - Two submit buttons, "Guide me" and "Answer it". Their aria-labels are `Guide me: ${shortLabel(title)}` and `Answer it: ${shortLabel(title)}`.
    - It is shown in `AssignmentItem` for incomplete assignments only.
  - `/help` page:
    - Heading "Help".
    - A "New tutor chat" button.
    - The list of threads, newest first: title, a mode label ("Guide me" / "Answer it" / "Tutor"), and the relative updated day via `dayLabel`. Each row links to `/help/{id}`.
    - Empty state: "No help chats yet. Open one from an assignment, or start a tutor chat."
  - Nav gets `{ href: "/help", label: "Help" }` after "Tests & assignments".

- [ ] **Step 1: Write the failing tests:**
  - actions:
    - `redirects to the thread`.
    - `bad mode redirects to dashboard and creates nothing`.
    - `another user's assignment redirects to dashboard`.
    - `never touches the paywall repo` (no gate dependency injected or called).
  - buttons: `renders both buttons with labelled names`.
  - item: `completed assignments have no help buttons`.
  - nav: `has Help`.
  - page: the empty state and the list (component-level tests with an injected repo, matching how existing pages are tested).
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** The page reads inside `<Suspense>`.
- [ ] **Step 4: Run** the full gates. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(help): help buttons, tutor chats and help history`

### Task 9: The thread page and chat client

**Files:**
- Create: `src/app/(app)/help/[threadId]/page.tsx`, `src/components/help/chat-thread.tsx` (+ test), `src/components/help/read-ndjson.ts` (+ test), `src/components/help/downscale-image.ts` (+ test)

**Interfaces:**
- Consumes: the Task 5 and Task 6 routes and `usePaywallFetch()`.
- Produces:
  - `readNdjson(body: ReadableStream<Uint8Array>): AsyncIterable<unknown>`: splits on `\n` across chunk boundaries and skips blank lines.
  - `downscaleImage(file: File, opts?: { maxEdge?: number; maxBytes?: number }): Promise<File>`:
    - PDFs and images already ≤ 4 MB with a long edge ≤ 2000 px are returned unchanged.
    - Otherwise it redraws on a canvas to a long edge of 2000 px as `image/jpeg`, at quality 0.85, stepping down by 0.1 until ≤ 4 MB.
    - Inject `createImageBitmap` and the canvas factory for tests.
  - The page loads the thread (unknown → `notFound()`), the messages, the attachments count, `helpConfig() !== null`, and `needsFile`: true only for an assignment thread whose context is null, or whose body is empty or whitespace-only (whether or not it has materials, which the model cannot open). `ChatThread` shows the prompt only while there are no messages and nothing uploaded. Tutor threads never need a file. It renders `<ChatThread …>` inside `<Suspense>`.
  - **`ChatThread` props:** `{ threadId, mode, title, initialMessages, attachmentCount, needsFile: boolean, aiReady: boolean }`.
    - **Ask for the file** (when `needsFile && initialMessages.length === 0 && attachmentCount === 0`): the panel reads "I can't open this assignment's files. Upload a PDF or a photo of it, or paste the questions below." There is an "Upload a file" button (`accept="application/pdf,image/png,image/jpeg,image/webp,image/gif"`), and the composer stays enabled for pasting.
    - **Mode hint** above the composer:
      - guide: "I'll guide you with questions and hints."
      - answer: "I'll give you a full answer with the work shown."
      - tutor: "Ask me about any subject."
    - **Sending:**
      - Disable the composer and show the student's message at once.
      - Stream the assistant text into a live bubble. Use `aria-live="polite"` on the message list.
      - On `done`, finalise the bubble.
      - On `error`, keep the draft text in the composer and show:
        - `AI_BUSY`: "Help is busy right now. Try again in a minute."
        - `AI_UNAVAILABLE`: "Something went wrong. Your use wasn't spent if nothing was answered. Try again."
    - **Non-200 responses** restore the draft and show inline:
      - 402 / 429: the provider handles them (modal / toast); no inline text.
      - 400: "That message couldn't be sent. Check it and try again."
      - 404: "This chat couldn't be found."
      - 401: "Your session ended. Sign in again." with a link to `/login`.
      - 403: "Finish setting up your account first." with a link to `/onboarding`.
      - 503 `AI_NOT_CONFIGURED`: "Homework help isn't set up yet."
      - Other 503s and network errors: "Help isn't available right now. Try again in a bit."
    - **Uploads:**
      - Run `downscaleImage`, then POST.
      - While uploading, the button reads "Uploading…".
      - On success, show a chip "File added" and enable sending with empty text.
      - 415: "Use a PDF, JPG, PNG, WebP or GIF."
      - 409: "You can add up to 3 files to a chat."
      - 400: "That file is too big. Try a smaller photo or PDF."
      - Others: "Couldn't upload that file. Try again."
    - **`!aiReady`:** show "Homework help isn't set up yet." and no composer.
    - **Incomplete messages** show "(reply cut off)" under them.

- [ ] **Step 1: Write the failing tests:**
  - read-ndjson:
    - `joins lines split across chunks`.
    - `ignores a trailing partial line at close`.
  - downscale-image:
    - `passes a small jpeg through`.
    - `shrinks a 6 MB 4000px photo to ≤ 4 MB and 2000px jpeg`.
    - `passes a pdf through`.
  - chat-thread (mock `fetch` through the provider):
    - `streams a reply into the list`.
    - `402 keeps the draft and opens the modal`.
    - `AI_UNAVAILABLE error line keeps the draft with copy`.
    - `401 shows sign-in link`.
    - `ask-for-file panel shows only before any message or file`.
    - `HEIC upload shows the type message`.
    - `aiReady false hides the composer`.
    - `sending twice quickly posts once`: the composer is disabled while in flight.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full gates. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(help): chat thread page with streaming and uploads`

### Task 10: Upgrade modal: session limit, in-flight guard and carried minors

**Files:**
- Modify: `src/components/paywall/upgrade-modal.tsx` (+ test), `src/lib/paywall/client.tsx` (+ test)

**Interfaces:**
- Produces:
  - **`SESSION_LIMIT` copy:**
    - Title: "This chat is full for today".
    - Body: `Free help chats hold up to ${FREE_SESSION_MESSAGES} of your messages a day. Come back tomorrow to keep going, or go Premium for unlimited help.`
  - **Existing `DAILY_LIMIT` copy** now uses `FREE_DAILY_HELP_USES`, not a literal 3.
  - **In-flight guard:** "Upgrade" and "Ask a parent" are disabled and show "Opening checkout…" / "Sending…" while their request runs. A second click starts nothing.
  - **Carried minors:**
    - "Sending" resets when `onAskParent` rejects.
    - An invalid `resetsAt` shows no time, rather than "Invalid Date".
    - The UTC-fallback reset text includes the date (e.g. "Dec 8, 12:00 AM").
    - The `role="status"` region is rendered empty and filled afterwards.
    - Drop the no-op `useMemo`.
    - Reopening resets the parent form.

- [ ] **Step 1: Write the failing tests:**
  - `SESSION_LIMIT shows its copy with 15`.
  - `double-click Upgrade posts once`.
  - `onAskParent rejection re-enables the form`.
  - `invalid resetsAt shows no time`.
  - `UTC fallback includes the date`.
  - `status region starts empty`.
  - `reopen resets the parent form`.
  - `parent 409 / error paths show their copy`.
  - `Back returns to the upgrade view`.
  - `no resetsAt omits the reset line`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full gates. Expected: PASS.
- [ ] **Step 5: Commit:** `fix(paywall): session-limit modal, upgrade in-flight guard and modal fixes`
- [ ] **Step 6: Update `docs/superpowers/plans/carry-forward.md`:** mark each Plan 4 item done, with its task number, and commit `docs: close Plan 4 carry-forward items`.

---

## Notes for later plans

- **Plan 6 (notes → study guides / generation)** reuses:
  - `withAiGate`'s `recordUsage` and `isAvailable`;
  - `HelpFileStore` and `sniffUpload` for PDF/image notes;
  - the NDJSON reader, if it streams.
- **Thread retention.** Threads, messages and uploads are kept until account deletion. When account and data deletion lands, storage objects under `${userId}/` must be removed too: cascades don't reach Storage.
- **Privacy page.** It must say that homework text and uploaded files are sent to Anthropic (spec §3). The milestone 10 legal pages own the wording.
- **Cost.** Help spend is visible only as tokens in `ai_usage`. The milestone 10 cost report should price it with `CLAUDE_HELP_MODEL`'s rates.
- **Concurrent sends into one session** can exceed 15 by a message or two (the count is read before the insert). This is accepted; the use count itself stays exact.
