"use client";

import { ActivationPoller } from "./activation-poller";

async function fetchStatus(): Promise<{ premium: boolean }> {
  const res = await fetch("/api/billing/status", { cache: "no-store" });
  if (!res.ok) throw new Error("status not ok");
  return (await res.json()) as { premium: boolean };
}

export function StatusPoller() {
  return <ActivationPoller fetchStatus={fetchStatus} intervalMs={2000} timeoutMs={30000} />;
}
