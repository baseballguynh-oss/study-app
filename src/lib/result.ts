/** The one success-or-error shape used by validators and services: `error` is a feature's error code. */
export type Result<T, E extends string> = { ok: true; value: T } | { ok: false; error: E };
