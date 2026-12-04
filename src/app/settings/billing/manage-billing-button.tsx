"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function ManageBillingButton({ paidByParent }: { paidByParent: boolean }) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  async function openPortal() {
    setBusy(true);
    try {
      const res = await fetch("/api/billing/portal", { method: "POST" });
      if (res.ok) {
        const { url } = (await res.json()) as { url?: string };
        if (url) {
          window.location.assign(url);
          return;
        }
      }
    } catch {
      // fall through to the error toast
    }
    toast("Couldn't open billing. Please try again.");
    setBusy(false);
  }

  return (
    <>
      <Button
        disabled={busy}
        onClick={() => {
          if (paidByParent) setConfirmOpen(true);
          else void openPortal();
        }}
      >
        Manage billing
      </Button>
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Manage billing</DialogTitle>
            <DialogDescription>
              A parent pays for this plan. Changes or cancellation will affect their card. Continue?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setConfirmOpen(false);
                void openPortal();
              }}
            >
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
