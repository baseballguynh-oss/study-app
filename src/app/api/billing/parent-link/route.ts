import { z } from "zod";
import { requestParentPayLink } from "@/lib/billing/parent-links";
import { withBillingAccess } from "@/lib/billing/route-helpers";
import { supabaseBillingRepo } from "@/lib/billing/supabase-repo";
import { getEmailSender } from "@/lib/email/default-sender";
import { env } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const bodySchema = z.object({ parentEmail: z.string().trim().max(254).email() });
const FALLBACK_NAME = "Your student";

function safeName(v: unknown): string {
  // display_name is validated at write time (<= 60 chars, no control characters); re-check on the way out.
  if (typeof v !== "string") return FALLBACK_NAME;
  const name = v.trim();
  return name && name.length <= 60 && !/[\u0000-\u001f\u007f]/.test(name) ? name : FALLBACK_NAME;
}

export function POST(req: Request): Promise<Response> {
  return withBillingAccess(async (userId) => {
    let json: unknown;
    try {
      json = await req.json();
    } catch {
      return Response.json({ code: "INVALID_EMAIL" }, { status: 400 });
    }
    const body = bodySchema.safeParse(json);
    if (!body.success) return Response.json({ code: "INVALID_EMAIL" }, { status: 400 });

    const admin = createSupabaseAdminClient();
    const { data: profile, error } = await admin.from("profiles").select("display_name").eq("id", userId).maybeSingle();
    if (error) throw new Error("profile lookup failed");

    const r = await requestParentPayLink(
      {
        repo: supabaseBillingRepo(admin),
        email: getEmailSender(),
        appUrl: env.APP_URL,
        now: () => new Date(),
        studentName: safeName(profile?.display_name),
      },
      { userId, parentEmail: body.data.parentEmail },
    );
    switch (r.kind) {
      case "sent":
        return Response.json({ ok: true });
      case "rate_limited":
        return Response.json({ code: "RATE_LIMITED" }, { status: 429 });
      case "already_premium":
        return Response.json({ code: "ALREADY_PREMIUM" }, { status: 409 });
      case "invalid_email":
        return Response.json({ code: "INVALID_EMAIL" }, { status: 400 });
    }
  });
}
