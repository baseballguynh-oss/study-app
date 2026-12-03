import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pg from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    pgUrl: string;
  }
}

const PORT = 54329;
const TEMPLATE = "study_template";
const root = path.resolve(import.meta.dirname, "../..");

let workDir: string | null = null;
let pgBin: string | null = null;
let dataDir: string | null = null;

function findPgBin(): string {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  const fallback = "/usr/lib/postgresql/16/bin";
  try {
    readdirSync(fallback);
    return fallback;
  } catch {
    return execFileSync("pg_config", ["--bindir"], { encoding: "utf8" }).trim();
  }
}

function run(bin: string, args: string[]): void {
  const asRoot = process.getuid?.() === 0;
  const cmd = asRoot ? "runuser" : path.join(pgBin!, bin);
  const full = asRoot ? ["-u", "postgres", "--", path.join(pgBin!, bin), ...args] : args;
  execFileSync(cmd, full, { stdio: ["ignore", "pipe", "pipe"] });
}

function startCluster(): string {
  pgBin = findPgBin();
  workDir = mkdtempSync(path.join(tmpdir(), "study-pg-"));
  chmodSync(workDir, 0o755);
  if (process.getuid?.() === 0) {
    execFileSync("chown", ["postgres", workDir]);
  }
  dataDir = path.join(workDir, "data");
  run("initdb", ["-D", dataDir, "-U", "postgres", "--auth=trust", "-E", "UTF8"]);
  run("pg_ctl", [
    "-D", dataDir, "-w", "-l", path.join(workDir, "postgres.log"),
    "-o", `-p ${PORT} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${workDir}`,
    "start",
  ]);
  return `postgres://postgres@127.0.0.1:${PORT}/postgres`;
}

function withDb(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

async function buildTemplate(adminUrl: string): Promise<void> {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`alter database ${TEMPLATE} is_template false`).catch(() => {});
    await admin.query(`drop database if exists ${TEMPLATE}`);
    await admin.query(`create database ${TEMPLATE}`);
  } finally {
    await admin.end();
  }

  const tpl = new pg.Client({ connectionString: withDb(adminUrl, TEMPLATE) });
  await tpl.connect();
  try {
    await tpl.query(readFileSync(path.join(root, "test/db/supabase-shim.sql"), "utf8"));
    const dir = path.join(root, "supabase/migrations");
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
      await tpl.query(readFileSync(path.join(dir, f), "utf8"));
    }
  } finally {
    await tpl.end();
  }

  const admin2 = new pg.Client({ connectionString: adminUrl });
  await admin2.connect();
  try {
    await admin2.query(`alter database ${TEMPLATE} is_template true`);
  } finally {
    await admin2.end();
  }
}

export default async function setup(project: TestProject) {
  try {
    const adminUrl = process.env.TEST_DATABASE_URL ?? startCluster();
    await buildTemplate(adminUrl);
    project.provide("pgUrl", adminUrl);
  } catch (err) {
    teardown();
    throw err;
  }
  return teardown;
}

function teardown(): void {
  if (dataDir && pgBin) {
    try {
      run("pg_ctl", ["-D", dataDir, "-m", "immediate", "-w", "stop"]);
    } catch {
      // not running
    }
  }
  if (workDir) rmSync(workDir, { recursive: true, force: true });
  workDir = dataDir = null;
}
