import { StatusPoller } from "./status-poller";

// The redirect (and its session_id) is never trusted; activation is confirmed only via /api/billing/status.
export default function BillingSuccessPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <StatusPoller />
    </main>
  );
}
