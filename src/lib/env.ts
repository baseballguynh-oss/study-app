import { z } from "zod";

const blankToUndefined = (v: unknown) => (v === "" ? undefined : v);
const optionalString = z.preprocess(blankToUndefined, z.string().min(1).optional());

const serverSchema = z
  .object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  STRIPE_SECRET_KEY: z
    .string()
    .startsWith("sk_test_", "STRIPE_SECRET_KEY must be a test mode key (sk_test_...)"),
  STRIPE_WEBHOOK_SECRET: z.string().startsWith("whsec_"),
  STRIPE_PRICE_ID: z.string().startsWith("price_"),
  // No trailing slash, so `${APP_URL}/path` never produces "//path".
  APP_URL: z
    .string()
    .url()
    .transform((u) => u.replace(/\/+$/, "")),
  EMAIL_FROM: z.string().min(1),
  RESEND_API_KEY: optionalString,
  // Google Classroom connection (all three or none). The token key is base64 of exactly 32 bytes.
  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  GOOGLE_TOKEN_KEY: z.preprocess(
    blankToUndefined,
    z
      .string()
      .refine((v) => Buffer.from(v, "base64").length === 32, "GOOGLE_TOKEN_KEY must be base64 of exactly 32 bytes")
      .optional(),
  ),
  // Assignment parsing with Claude, and the background-job secret.
  ANTHROPIC_API_KEY: optionalString,
  CLAUDE_PARSE_MODEL: z.preprocess(blankToUndefined, z.string().min(1).default("claude-haiku-5-5")),
  CLAUDE_HELP_MODEL: z.preprocess(blankToUndefined, z.string().min(1).default("claude-sonnet-5-5")),
  // Unset or "" means the default; whitespace-only must not coerce to 0, and the budget must be finite.
  AI_BACKGROUND_DAILY_BUDGET_USD: z.preprocess(
    (v) => (typeof v === "string" && v !== "" && v.trim() === "" ? Number.NaN : blankToUndefined(v)),
    z.coerce.number().finite().min(0).default(1),
  ),
  CRON_SECRET: z.preprocess(blankToUndefined, z.string().min(32, "CRON_SECRET must be at least 32 characters").optional()),
  })
  .superRefine((e, ctx) => {
    const set = [e.GOOGLE_CLIENT_ID, e.GOOGLE_CLIENT_SECRET, e.GOOGLE_TOKEN_KEY].filter((v) => v !== undefined).length;
    if (set !== 0 && set !== 3) {
      ctx.addIssue({
        code: "custom",
        message: "Set all of GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_TOKEN_KEY, or none",
      });
    }
  });

const publicSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
});

export type ServerEnv = z.infer<typeof serverSchema>;
export type PublicEnv = z.infer<typeof publicSchema>;

function format(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
}

export function parseServerEnv(raw: Record<string, string | undefined>): ServerEnv {
  const result = serverSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid server environment: ${format(result.error)}`);
  }
  return result.data;
}

export function parsePublicEnv(raw: Record<string, string | undefined>): PublicEnv {
  const result = publicSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid public environment: ${format(result.error)}`);
  }
  return result.data;
}

function lazy<T extends object>(load: () => T): T {
  let cached: T | undefined;
  const get = () => (cached ??= load());
  return new Proxy({} as T, {
    get: (_t, prop) => Reflect.get(get(), prop),
    has: (_t, prop) => Reflect.has(get(), prop),
    ownKeys: () => Reflect.ownKeys(get()),
    getOwnPropertyDescriptor: (_t, prop) => {
      const d = Reflect.getOwnPropertyDescriptor(get(), prop);
      return d && { ...d, configurable: true };
    },
  });
}

/** Server-only env, validated on first access. */
export const env: ServerEnv = lazy(() => parseServerEnv(process.env));

/** Client-safe env. NEXT_PUBLIC_* must be referenced statically so Next can inline them. */
export const publicEnv: PublicEnv = lazy(() =>
  parsePublicEnv({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  }),
);
