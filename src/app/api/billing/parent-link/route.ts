import { z } from "zod";
import { requestParentPayLink } from "@/lib/billing/parent-links";
import { withBillingAccess } from "@/lib/billing/route-helpers";
import { supabaseBillingRepo } from "@/lib/billing/supabase-repo";
import { getEmailSender } from "@/lib/email/default-sender";
import { env } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const bodySchema = z.object({ parentEmail: z.string().trim().max(254).email() });

export function POST(req: Request): Promise<Response> {
  return withBillingAccess("billing/parent-link", async (userId) => {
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
        // requestParentPayLink filters the name through studentNameForEmail.
        studentName: typeof profile?.display_name === "string" ? profile.display_name : "",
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
