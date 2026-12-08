import { unstable_rethrow } from "next/navigation";
import { accessDeniedResponse, type UserAccess } from "@/lib/auth/access";
import { logRouteError } from "@/lib/log-error";
import { gateAi } from "./gate";
import type { AiFeature } from "./features";
import { BadRequestError, ThreadNotFoundError, type GateResult, type PaywallRepo } from "./types";

export type AiGateDeps = { getAccess: () => Promise<UserAccess>; repo: PaywallRepo; now?: () => Date };

export type AiCtx<R> = {
  userId: string;
  gate: Extract<GateResult, { ok: true }>;
  /** The Next.js route context, passed through untouched. */
  route: R;
  recordUsage(inputTokens: number, outputTokens: number): Promise<void>;
  /** Gives back the free use this request was charged. No-op unless gate.charged. */
  refundUse(): Promise<void>;
};

let cachedDeps: Promise<AiGateDeps> | undefined;

// Real implementations are loaded lazily: they pull in server-only modules (next/headers, service role key).
// The admin client is built once per module, not per request.
function defaultDeps(): Promise<AiGateDeps> {
  cachedDeps ??= (async () => {
    const [{ getUserAccess }, { createSupabaseAdminClient }, { supabasePaywallRepo }] = await Promise.all([
      import("@/lib/supabase/server"),
      import("@/lib/supabase/admin"),
      import("./supabase-repo"),
    ]);
    return { getAccess: getUserAccess, repo: supabasePaywallRepo(createSupabaseAdminClient()) };
  })();
  cachedDeps.catch(() => {
    cachedDeps = undefined; // do not cache a failed construction
  });
  return cachedDeps;
}

/**
 * Wraps an AI route: requires a signed-in, onboarded user, then applies the paywall gate.
 * Fails closed: if the gate cannot be evaluated the handler is never called (503).
 */
export function withAiGate<R = unknown>(
  feature: AiFeature,
  handler: (req: Request, ctx: AiCtx<R>) => Promise<Response>,
  opts: {
    getThreadId?: (req: Request, route: R) => Promise<string>;
    deps?: AiGateDeps;
    isAvailable?: () => boolean;
  } = {},
): (req: Request, route: R) => Promise<Response> {
  return async (req, route) => {
    if (opts.isAvailable && !opts.isAvailable()) {
      return Response.json({ code: "AI_NOT_CONFIGURED" }, { status: 503 });
    }
    let deps: AiGateDeps;
    let userId: string;
    let threadId: string | undefined;
    let gate: GateResult;
    let now: Date | undefined;
    try {
      deps = opts.deps ?? (await defaultDeps());
      const access = await deps.getAccess();
      if (access.kind !== "ok") return accessDeniedResponse(access);
      userId = access.userId;
      threadId = opts.getThreadId ? await opts.getThreadId(req.clone(), route) : undefined;
      now = deps.now?.();
      gate = await gateAi(deps.repo, { userId, feature, threadId, now });
    } catch (err) {
      if (err instanceof BadRequestError) return Response.json({ code: "BAD_REQUEST" }, { status: 400 });
      if (err instanceof ThreadNotFoundError) return Response.json({ code: "THREAD_NOT_FOUND" }, { status: 404 });
      unstable_rethrow(err); // Next.js control flow (redirect, prerender bail-out) is not a failure.
      logRouteError({ feature }, err);
      return Response.json({ code: "GATE_UNAVAILABLE" }, { status: 503 });
    }
    if (!gate.ok) return Response.json(gate.body, { status: gate.status });

    const { repo } = deps;
    const clock = () => deps.now?.() ?? new Date();
    return handler(req, {
      userId,
      gate,
      route,
      async recordUsage(inputTokens, outputTokens) {
        try {
          await repo.recordAiMessage(userId, inputTokens, outputTokens, clock());
        } catch (err) {
          logRouteError({ feature }, err);
        }
      },
      async refundUse() {
        if (!gate.charged || !threadId) return;
        try {
          await repo.refundHelpUse(userId, threadId, clock());
        } catch (err) {
          logRouteError({ feature }, err);
        }
      },
    });
  };
}
