import { unstable_rethrow } from "next/navigation";
import { accessDeniedResponse, type UserAccess } from "@/lib/auth/access";
import { logRouteError } from "@/lib/log-error";
import { gateAi } from "./gate";
import type { AiFeature } from "./features";
import type { GateResult, PaywallRepo } from "./types";

type Deps = { getAccess: () => Promise<UserAccess>; repo: PaywallRepo; now?: () => Date };

// Real implementations are loaded lazily: they pull in server-only modules (next/headers, service role key).
async function defaultDeps(): Promise<Deps> {
  const [{ getUserAccess }, { createSupabaseAdminClient }, { supabasePaywallRepo }] = await Promise.all([
    import("@/lib/supabase/server"),
    import("@/lib/supabase/admin"),
    import("./supabase-repo"),
  ]);
  return { getAccess: getUserAccess, repo: supabasePaywallRepo(createSupabaseAdminClient()) };
}

/**
 * Wraps an AI route: requires a signed-in, onboarded user, then applies the paywall gate.
 * Fails closed: if the gate cannot be evaluated the handler is never called (503).
 */
export function withAiGate(
  feature: AiFeature,
  handler: (req: Request, ctx: { userId: string; gate: Extract<GateResult, { ok: true }> }) => Promise<Response>,
  opts: { getThreadId?: (req: Request) => Promise<string>; deps?: Deps } = {},
): (req: Request) => Promise<Response> {
  return async (req) => {
    let userId: string;
    let gate: GateResult;
    try {
      const deps = opts.deps ?? (await defaultDeps());
      const access = await deps.getAccess();
      if (access.kind !== "ok") return accessDeniedResponse(access);
      userId = access.userId;
      const threadId = opts.getThreadId ? await opts.getThreadId(req) : undefined;
      gate = await gateAi(deps.repo, { userId, feature, threadId, now: deps.now?.() });
    } catch (err) {
      unstable_rethrow(err); // Next.js control flow (redirect, prerender bail-out) is not a failure.
      logRouteError({ feature }, err);
      return Response.json({ code: "GATE_UNAVAILABLE" }, { status: 503 });
    }
    if (!gate.ok) return Response.json(gate.body, { status: gate.status });
    return handler(req, { userId, gate });
  };
}
