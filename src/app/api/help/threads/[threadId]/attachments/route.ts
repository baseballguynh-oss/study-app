import { createAttachmentsHandler } from "@/lib/help/attachments-handler";

/** POST /api/help/threads/{threadId}/attachments: stores one assignment file (PDF or image). Needs access; not paywall-gated. */
export const POST = createAttachmentsHandler({
  // Loaded lazily: the service-role client is built only after access and the thread id pass.
  help: async () => {
    const [{ createSupabaseAdminClient }, { supabaseHelpRepo }, { supabaseFileStore }] = await Promise.all([
      import("@/lib/supabase/admin"),
      import("@/lib/help/supabase-repo"),
      import("@/lib/help/file-store"),
    ]);
    const admin = createSupabaseAdminClient();
    return { repo: supabaseHelpRepo(admin), files: supabaseFileStore(admin) };
  },
  log: (code) => console.error("[route-error]", { feature: "help", code }),
});
