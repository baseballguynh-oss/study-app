"use client";

import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import {
  UpgradeModal,
  type ParentLinkResult,
} from "@/components/paywall/upgrade-modal";
import { Toaster } from "@/components/ui/sonner";
import type { FairUseBody, UpgradeRequiredBody } from "./types";

type PaywallFetch = (
  input: RequestInfo,
  init?: RequestInit,
) => Promise<Response>;

const PaywallContext = createContext<PaywallFetch | null>(null);

export function usePaywallFetch(): PaywallFetch {
  const ctx = useContext(PaywallContext);
  if (!ctx)
    throw new Error("usePaywallFetch must be used inside <PaywallProvider>");
  return ctx;
}

type ModalState = {
  open: boolean;
  reason: UpgradeRequiredBody["reason"];
  resetsAt?: string;
};

async function readBody(res: Response): Promise<unknown> {
  try {
    return await res.clone().json();
  } catch {
    return null;
  }
}

export function PaywallProvider({ children }: { children: ReactNode }) {
  const [modal, setModal] = useState<ModalState>({
    open: false,
    reason: "DAILY_LIMIT",
  });

  const paywallFetch = useCallback<PaywallFetch>(async (input, init) => {
    const res = await fetch(input, init);
    if (res.status === 402) {
      const body = (await readBody(res)) as UpgradeRequiredBody | null;
      if (body?.code === "UPGRADE_REQUIRED") {
        setModal({ open: true, reason: body.reason, resetsAt: body.resetsAt });
      }
    } else if (res.status === 429) {
      const body = (await readBody(res)) as FairUseBody | null;
      if (body?.code === "FAIR_USE_LIMIT") {
        toast("You've hit today's limit. Try again later.");
      }
    }
    return res;
  }, []);

  const onUpgrade = useCallback(async () => {
    try {
      const res = await fetch("/api/billing/checkout", { method: "POST" });
      if (res.ok) {
        const { url } = (await res.json()) as { url: string };
        window.location.assign(url);
        return;
      }
      if (res.status === 409) {
        const body = (await readBody(res)) as { code?: string } | null;
        if (body?.code === "ALREADY_PREMIUM") {
          toast("You already have Premium.");
          setModal((m) => ({ ...m, open: false }));
          return;
        }
      }
    } catch {
      // fall through to the generic error toast
    }
    toast("Couldn't start checkout. Please try again.");
  }, []);

  const onAskParent = useCallback(
    async (parentEmail: string): Promise<ParentLinkResult> => {
      try {
        const res = await fetch("/api/billing/parent-link", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ parentEmail }),
        });
        if (res.ok) return "sent";
        if (res.status === 429) return "rate_limited";
        if (res.status === 409) return "already_premium";
      } catch {
        // fall through
      }
      return "error";
    },
    [],
  );

  return (
    <PaywallContext.Provider value={paywallFetch}>
      {children}
      <UpgradeModal
        open={modal.open}
        reason={modal.reason}
        resetsAt={modal.resetsAt}
        onOpenChange={(open) => setModal((m) => ({ ...m, open }))}
        onUpgrade={onUpgrade}
        onAskParent={onAskParent}
      />
      <Toaster />
    </PaywallContext.Provider>
  );
}
