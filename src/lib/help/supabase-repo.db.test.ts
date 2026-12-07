import type { SupabaseClient } from "@supabase/supabase-js";
import type pg from "pg";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { asService, freshDb, insertUser, resetRole } from "../../../test/db/helpers";
import { supabaseHelpRepo } from "./supabase-repo";
import { HelpRepoError, type HelpRepo } from "./types";

// There is no PostgREST here, so the client is a replaying stub: it captures each builder call exactly as the repo
// made it, then translates the capture mechanically into one SQL statement and runs it as service_role against the
// real migrations. RPCs are called by name with named arguments.

let db: pg.Client;
let a: string;
let b: string;
let repo: HelpRepo;

beforeEach(async () => {
  db = await freshDb();
  a = await insertUser(db);
  b = await insertUser(db);
  repo = supabaseHelpRepo(replayingClient());
});
afterEach(async () => {
  await db.end();
});

const ident = (n: string) => {
  if (!/^[a-z_]+$/.test(n)) throw new Error(`bad identifier ${n}`);
  return n;
};
const toApi = (v: unknown): unknown =>
  v instanceof Date
    ? v.toISOString()
    : Array.isArray(v)
      ? v.map(toApi)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toApi(x)]))
        : v;

async function asServiceRun(sql: string, values: unknown[]) {
  await asService(db);
  try {
    return (await db.query(sql, values)).rows.map(toApi) as Record<string, unknown>[];
  } finally {
    await resetRole(db);
  }
}

function replayingClient(): SupabaseClient {
  const builder = (start: unknown[]) => {
    const log: unknown[][] = [start];
    const q: Record<string, unknown> = {};
    for (const m of ["select", "insert", "eq", "in", "is", "order", "limit"]) {
      q[m] = (...args: unknown[]) => (log.push([m, ...args]), q);
    }
    const exec = async () => {
      try {
        return { data: await run(log), error: null };
      } catch (e) {
        const err = e as { message: string; code?: string };
        return { data: null, error: { message: err.message, code: err.code } };
      }
    };
    const one = (required: boolean) => async () => {
      const r = await exec();
      if (r.error) return r;
      const rows = r.data as unknown[];
      if (required && rows.length !== 1) return { data: null, error: { message: "no single row", code: "PGRST116" } };
      return { data: rows[0] ?? null, error: null };
    };
    q.maybeSingle = one(false);
    q.single = one(true);
    q.then = (resolve: (v: unknown) => void, reject: (e: unknown) => void) => exec().then(resolve, reject);
    return q;
  };
  return {
    from: (table: string) => builder(["from", table]),
    rpc: (name: string, args: Record<string, unknown>) => builder(["rpc", name, args]),
  } as unknown as SupabaseClient;
}

async function run(log: unknown[][]): Promise<unknown> {
  const [[kind, target, rpcArgs], ...rest] = log as [string, string, Record<string, unknown>][];
  if (kind === "rpc") {
    const { rows: meta } = await db.query<{ proretset: boolean; typtype: string }>(
      "select p.proretset, t.typtype from pg_proc p join pg_type t on t.oid = p.prorettype where p.proname = $1",
      [target],
    );
    if (meta.length !== 1) throw Object.assign(new Error(`no function ${target}`), { code: "PGRST202" });
    const keys = Object.keys(rpcArgs);
    const named = keys.map((k, i) => `${ident(k)} => $${i + 1}`).join(", ");
    const values = keys.map((k) => rpcArgs[k]);
    const fn = `public.${ident(target)}(${named})`;
    const { proretset, typtype } = meta[0];
    // PostgREST returns a function's rows as an array.
    if (proretset && (typtype === "c" || typtype === "p")) return asServiceRun(`select * from ${fn}`, values);
    const rows = await asServiceRun(`select ${fn} as r`, values);
    return proretset ? rows.map((r) => r.r) : (rows[0]?.r ?? null);
  }

  const table = ident(target);
  const values: unknown[] = [];
  const bind = (v: unknown) => (values.push(v), `$${values.length}`);
  const where: string[] = [];
  const order: string[] = [];
  let op = "select";
  let payload: Record<string, unknown> = {};
  let returning = "*";
  let limit = "";
  for (const [m, ...args] of rest as unknown[][]) {
    if (m === "insert") {
      op = "insert";
      payload = args[0] as Record<string, unknown>;
    } else if (m === "select") {
      returning = (args[0] as string).split(/,\s*/).map((c) => `t.${ident(c)}`).join(", ");
    } else if (m === "eq") where.push(`t.${ident(args[0] as string)} = ${bind(args[1])}`);
    else if (m === "in") where.push(`t.${ident(args[0] as string)} = any(${bind(args[1])})`);
    else if (m === "is" && args[1] === null) where.push(`t.${ident(args[0] as string)} is null`);
    else if (m === "order") {
      order.push(`t.${ident(args[0] as string)} ${(args[1] as { ascending: boolean }).ascending ? "asc" : "desc"}`);
    } else if (m === "limit") limit = ` limit ${Number(args[0])}`;
    else throw new Error(`unsupported call ${String(m)}`);
  }
  const cond = where.length ? ` where ${where.join(" and ")}` : "";
  if (op === "select") {
    return asServiceRun(
      `select ${returning} from public.${table} t${cond}${order.length ? ` order by ${order.join(", ")}` : ""}${limit}`,
      values,
    );
  }
  const cols = Object.keys(payload).map(ident);
  return asServiceRun(
    `insert into public.${table} as t (${cols.join(", ")}) values (${cols.map((c) => bind(payload[c])).join(", ")}) returning ${returning}`,
    values,
  );
}

async function q<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  await resetRole(db);
  return (await db.query(sql, values)).rows as T[];
}

async function manualAssignment(user: string, title = "Essay"): Promise<string> {
  return (
    await q<{ id: string }>(
      "insert into assignments (user_id, title, due_at, course_label) values ($1, $2, '2026-12-10T23:59:00Z', 'English') returning id",
      [user, title],
    )
  )[0].id;
}

async function classroomAssignment(user: string, body: string, materials: unknown): Promise<string> {
  const course = (
    await q<{ id: string }>("insert into courses (user_id, classroom_id, name) values ($1, 'c1', 'Bio') returning id", [user])
  )[0].id;
  const item = (
    await q<{ id: string }>(
      `insert into classroom_items (user_id, course_id, classroom_id, kind, title, body, posted_at, content_hash, materials)
       values ($1, $2, 'w1', 'coursework', 'Lab report', $3, '2026-12-01T09:00:00Z', 'h', $4::jsonb) returning id`,
      [user, course, body, JSON.stringify(materials)],
    )
  )[0].id;
  return (
    await q<{ id: string }>(
      `insert into assignments (user_id, title, due_at, course_label, source, source_item_id)
       values ($1, 'Lab report', '2026-12-12T23:59:00Z', 'Bio', 'classroom', $2) returning id`,
      [user, item],
    )
  )[0].id;
}

const PNG = { mediaType: "image/png" as const, sizeBytes: 100 };

describe("openAssignmentThread", () => {
  test("creates once and switches mode", async () => {
    const assignment = await manualAssignment(a, "Essay");
    const first = await repo.openAssignmentThread(a, assignment, "guide");
    expect(first).toMatchObject({ mode: "guide", title: "Essay", assignmentId: assignment });
    await q("update assignments set title = 'Renamed' where id = $1", [assignment]);
    const second = await repo.openAssignmentThread(a, assignment, "answer");
    expect(second?.id).toBe(first?.id);
    expect(second).toMatchObject({ mode: "answer", title: "Essay" }); // snapshot title is kept
    expect(await q("select id from chat_threads")).toHaveLength(1);
  });

  test("returns null for another user's assignment", async () => {
    const assignment = await manualAssignment(b);
    expect(await repo.openAssignmentThread(a, assignment, "guide")).toBeNull();
    expect(await repo.openAssignmentThread(a, "00000000-0000-4000-8000-000000000000", "guide")).toBeNull();
    expect(await q("select id from chat_threads")).toHaveLength(0);
  });
});

describe("assignmentContext", () => {
  test("reads body and materials from the classroom item", async () => {
    const materials = [
      { title: "Rubric", link: "https://example.com/rubric" },
      { title: "Notes", link: null },
    ];
    const assignment = await classroomAssignment(a, "Write up the lab.", materials);
    const thread = await repo.openAssignmentThread(a, assignment, "guide");
    expect(await repo.assignmentContext(a, thread!.id)).toEqual({
      title: "Lab report",
      courseLabel: "Bio",
      dueAt: "2026-12-12T23:59:00.000Z",
      body: "Write up the lab.",
      materials,
    });
    expect(await repo.assignmentContext(b, thread!.id)).toBeNull();
  });

  test("manual assignments have an empty body and no materials; tutor threads have no context", async () => {
    const thread = await repo.openAssignmentThread(a, await manualAssignment(a), "answer");
    expect(await repo.assignmentContext(a, thread!.id)).toEqual({
      title: "Essay",
      courseLabel: "English",
      dueAt: "2026-12-10T23:59:00.000Z",
      body: "",
      materials: [],
    });
    expect(await repo.assignmentContext(a, (await repo.createTutorThread(a)).id)).toBeNull();
  });

  test("is null after the assignment is deleted, and getThread still returns the snapshot title", async () => {
    const assignment = await manualAssignment(a, "Essay");
    const thread = await repo.openAssignmentThread(a, assignment, "guide");
    await q("delete from assignments where id = $1", [assignment]);
    expect(await repo.assignmentContext(a, thread!.id)).toBeNull();
    expect(await repo.getThread(a, thread!.id)).toMatchObject({ title: "Essay", assignmentId: null });
  });
});

describe("threads", () => {
  test("createTutorThread and getThread are scoped to the user", async () => {
    const t = await repo.createTutorThread(a);
    expect(t).toMatchObject({ mode: "tutor", title: "Tutor chat", assignmentId: null });
    expect(await repo.getThread(a, t.id)).toEqual(t);
    expect(await repo.getThread(b, t.id)).toBeNull();
  });

  test("listThreads is newest first", async () => {
    const t1 = await repo.createTutorThread(a);
    const t2 = await repo.createTutorThread(a);
    const t3 = await repo.createTutorThread(a);
    await repo.createTutorThread(b);
    await repo.saveExchange(a, t1.id, { content: "hi" }, { content: "hello", incomplete: false });
    expect((await repo.listThreads(a, 10)).map((t) => t.id)).toEqual([t1.id, t3.id, t2.id]);
    expect(await repo.listThreads(a, 2)).toHaveLength(2);
  });
});

describe("attachments and exchanges", () => {
  test("saveExchange orders user before assistant and claims attachments", async () => {
    const thread = await repo.createTutorThread(a);
    const att = await repo.addAttachment(a, thread.id, { id: crypto.randomUUID(), storagePath: `${a}/x.png`, ...PNG });
    expect(att).toMatchObject({ messageId: null, storagePath: `${a}/x.png`, sizeBytes: 100 });
    expect(await repo.listAttachments(a, thread.id)).toEqual([att]);

    const ids = await repo.saveExchange(a, thread.id, { content: "What is this?" }, { content: "Partial", incomplete: true });
    const messages = await repo.listMessages(a, thread.id);
    expect(messages.map((m) => [m.id, m.role, m.content, m.incomplete])).toEqual([
      [ids.userMessageId, "user", "What is this?", false],
      [ids.assistantMessageId, "assistant", "Partial", true],
    ]);
    expect(messages[0].attachmentIds).toEqual([att.id]);
    expect(messages[1].attachmentIds).toEqual([]);
    expect(await repo.listAttachments(a, thread.id)).toEqual([{ ...att, messageId: ids.userMessageId }]);

    const before = (await repo.getThread(a, thread.id))!.updatedAt;
    await repo.saveExchange(a, thread.id, { content: "Again" }, { content: "Ok", incomplete: false });
    expect((await repo.getThread(a, thread.id))!.updatedAt >= before).toBe(true);
    expect((await repo.listMessages(a, thread.id)).map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect((await repo.listAttachments(a, thread.id))[0].messageId).toBe(ids.userMessageId); // not re-claimed
  });

  test("saveExchange on another user's thread throws HelpRepoError", async () => {
    const thread = await repo.createTutorThread(b);
    await expect(repo.saveExchange(a, thread.id, { content: "x" }, { content: "y", incomplete: false })).rejects.toMatchObject({
      name: "HelpRepoError",
      code: "P0002",
    });
    await expect(repo.saveExchange(a, thread.id, { content: "x" }, { content: "y", incomplete: false })).rejects.toBeInstanceOf(
      HelpRepoError,
    );
    expect(await q("select id from chat_messages")).toHaveLength(0);
  });

  test("addAttachment and listMessages reject another user's thread", async () => {
    const thread = await repo.createTutorThread(b);
    await expect(repo.addAttachment(a, thread.id, { id: crypto.randomUUID(), storagePath: `${a}/y.png`, ...PNG })).rejects.toBeInstanceOf(
      HelpRepoError,
    );
    expect(await repo.listMessages(a, thread.id)).toEqual([]);
    expect(await repo.listAttachments(a, thread.id)).toEqual([]);
  });
});
