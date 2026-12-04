import Stripe from "stripe";

export type ErrorLogFields = { name: string; type?: string; code?: string; statusCode?: number };

// Only short identifier-like values are copied into logs; anything else could carry customer data.
const SAFE = /^[A-Za-z0-9_.-]{1,64}$/;
const safe = (v: unknown): string | undefined => (typeof v === "string" && SAFE.test(v) ? v : undefined);

/**
 * The parts of an error that are safe to log: its name and, for Stripe errors, type/code/statusCode.
 * Never the message (Stripe and Postgres messages can contain emails, ids and tokens).
 */
export function errorLogFields(err: unknown): ErrorLogFields {
  if (!(err instanceof Error)) return { name: "unknown" };
  const fields: ErrorLogFields = { name: safe(err.name) ?? "unknown" };
  if (err instanceof Stripe.errors.StripeError) {
    const type = safe(err.type);
    const code = safe(err.code);
    if (type) fields.type = type;
    if (code) fields.code = code;
    if (Number.isInteger(err.statusCode)) fields.statusCode = err.statusCode;
  }
  return fields;
}

/** One structured line for a swallowed route error. Never pass request bodies, emails or tokens in `scope`. */
export function logRouteError(scope: { route: string } | { feature: string }, err: unknown): void {
  console.error("[route-error]", { ...scope, ...errorLogFields(err) });
}
