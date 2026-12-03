import { randomUUID } from "node:crypto";
import pg from "pg";
import { inject } from "vitest";

function withDb(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

/** Clones the migrated template into a new database; returns a superuser client. */
export async function freshDb(): Promise<pg.Client> {
  const adminUrl = inject("pgUrl");
  const name = `t_${randomUUID().replaceAll("-", "")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`create database ${name} template study_template`);
  } finally {
    await admin.end();
  }
  const db = new pg.Client({ connectionString: withDb(adminUrl, name) });
  await db.connect();
  return db;
}

export async function insertUser(
  db: pg.Client,
  opts: { email?: string; timezone?: string | null } = {},
): Promise<string> {
  const email = opts.email ?? `u-${randomUUID()}@example.com`;
  const { rows } = await db.query<{ id: string }>(
    "insert into auth.users (email) values ($1) returning id",
    [email],
  );
  const id = rows[0].id;
  if (opts.timezone !== undefined) {
    await db.query("update public.profiles set timezone = $1 where id = $2", [opts.timezone, id]);
  }
  return id;
}

export async function asUser(db: pg.Client, userId: string | null): Promise<void> {
  await db.query("reset role");
  if (userId === null) {
    await db.query("select set_config('request.jwt.claims', '', false)");
    await db.query("set role anon");
    return;
  }
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ sub: userId, role: "authenticated" }),
  ]);
  await db.query("set role authenticated");
}

export async function asService(db: pg.Client): Promise<void> {
  await db.query("reset role");
  await db.query("set role service_role");
}

export async function resetRole(db: pg.Client): Promise<void> {
  await db.query("reset role");
}

/** Opens a new, separate connection to the same database as `db` (for real concurrency tests). */
export async function connectSameDb(db: pg.Client): Promise<pg.Client> {
  const { host, port, user, database } = db as unknown as {
    host: string;
    port: number;
    user: string;
    database: string;
  };
  const client = new pg.Client({ host, port, user, database });
  await client.connect();
  return client;
}
