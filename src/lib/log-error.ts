import Stripe from "stripe";

export type ErrorLogFields = { name: string; type?: string; code?: string; statusCode?: number };

// Only short identifier-like values are copied into logs; anything else could carry customer data.
const SAFE = /^[A-Za-z0-9_.-]{1,64}$/;
const safe = (v: unknown): string | undefined => (typeof v === "string" && SAFE.test(v) ? v : undefined);

/**
 * The parts of an error that are safe to log: its name, a short identifier-like `code` (Postgres or Stripe) and, for
 * Stripe errors, type/statusCode.
 * Never the message (Stripe and Postgres messages can contain emails, ids and tokens).
 */
export function errorLogFields(err: unknown): ErrorLogFields {
  if (!(err instanceof Error)) return { name: "unknown" };
  const fields: ErrorLogFields = { name: safe(err.name) ?? "unknown" };
  // Stripe codes ("resource_missing") and Postgres codes ("42501") both live on `code`; only a short identifier passes.
  const code = safe((err as { code?: unknown }).code);
  if (code) fields.code = code;
  if (err instanceof Stripe.errors.StripeError) {
    const type = safe(err.type);
    if (type) fields.type = type;
    if (Number.isInteger(err.statusCode)) fields.statusCode = err.statusCode;
  }
  return fields;
}

/** One structured line for a swallowed route error. Never pass request bodies, emails or tokens in `scope`. */
export function logRouteError(scope: { route: string } | { feature: string }, err: unknown): void {
  console.error("[route-error]", { ...scope, ...errorLogFields(err) });
}
