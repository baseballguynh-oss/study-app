export type DbError = { message: string; code?: string } | null;

/** Throws on a database error, keeping the Postgres code on `.code` (the message stays out of logs). */
export function check(error: DbError, what: string): void {
  if (error) {
    throw Object.assign(new Error(`${what} failed${error.code ? ` (${error.code})` : ""}: ${error.message}`), {
      code: error.code,
    });
  }
}

/** Postgres insufficient_privilege: what a row-level-security check reports when it rejects a write. */
export const RLS_DENIED = "42501";
export const isRlsDenied = (error: { code?: string } | null): boolean => error?.code === RLS_DENIED;

// Postgres returns timestamptz as "2026-12-04T12:10:00+00:00"; normalize to ISO.
export const iso = (s: string): string => new Date(s).toISOString();
