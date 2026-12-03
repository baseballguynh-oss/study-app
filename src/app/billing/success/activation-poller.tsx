"use client";

import { useEffect, useState } from "react";

type Phase = "pending" | "active" | "delayed";

export function ActivationPoller({
  fetchStatus,
  intervalMs = 2000,
  timeoutMs = 30000,
}: {
  fetchStatus: () => Promise<{ premium: boolean }>;
  intervalMs?: number;
  timeoutMs?: number;
}) {
  const [phase, setPhase] = useState<Phase>("pending");

  useEffect(() => {
    let done = false;
    let inFlight = false;
    const stop = () => {
      done = true;
      clearInterval(interval);
      clearTimeout(timeout);
    };
    const tick = async () => {
      if (done || inFlight) return;
      inFlight = true;
      try {
        const { premium } = await fetchStatus();
        if (premium && !done) {
          stop();
          setPhase("active");
        }
      } catch {
        // A failed poll is just "not yet"; keep trying until the timeout.
      } finally {
        inFlight = false;
      }
    };
    const interval = setInterval(tick, intervalMs);
    void tick(); // check immediately; the webhook may already have landed
    const timeout = setTimeout(() => {
      if (done) return;
      stop();
      setPhase("delayed");
    }, timeoutMs);
    return stop;
  }, [fetchStatus, intervalMs, timeoutMs]);

  if (phase === "active") {
    return (
      <div role="status" className="flex flex-col items-center gap-2 text-center">
        <h1 className="text-2xl font-semibold">You&apos;re Premium! 🎉</h1>
        <a href="/dashboard" className="text-sm underline">
          Go to dashboard
        </a>
      </div>
    );
  }
  if (phase === "delayed") {
    return (
      <p role="status" className="text-center">
        Payment received — activation is taking longer than usual. Refresh in a minute.
      </p>
    );
  }
  return (
    <p role="status" className="text-center">
      Activating Premium…
    </p>
  );
}
