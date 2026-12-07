import { helpConfig } from "@/lib/help/config";
import { createMessagesHandler } from "@/lib/help/messages-handler";

/** POST /api/help/threads/{threadId}/messages: streams one help reply as NDJSON, behind the paywall gate. */
export const POST = createMessagesHandler({
  isAvailable: () => helpConfig() !== null,
  // Loaded lazily: the service-role client and the Claude client are built only after access and the gate pass.
  help: async () => (await import("@/lib/help/server")).helpServerDeps(),
  log: (code) => console.error("[route-error]", { feature: "help", code }),
});
