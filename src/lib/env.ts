import { z } from "zod";

const serverSchema = z.object({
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
  RESEND_API_KEY: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(1).optional()),
});

const publicSchema = serverSchema.pick({
  NEXT_PUBLIC_SUPABASE_URL: true,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: true,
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
