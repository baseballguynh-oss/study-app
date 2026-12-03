"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { UpgradeRequiredBody } from "@/lib/paywall/types";

export type ParentLinkResult = "sent" | "rate_limited" | "already_premium" | "error";

const PARENT_LINK_MESSAGES: Record<ParentLinkResult, string> = {
  sent: "Sent! We emailed your parent a secure payment link.",
  rate_limited: "You've sent too many requests today. Try again tomorrow.",
  already_premium: "You already have Premium.",
  error: "Something went wrong. Please try again.",
};

export type UpgradeModalProps = {
  open: boolean;
  reason: UpgradeRequiredBody["reason"];
  resetsAt?: string;
  onOpenChange: (open: boolean) => void;
  onUpgrade: () => void;
  onAskParent: (parentEmail: string) => Promise<ParentLinkResult>;
};

export function UpgradeModal({
  open,
  reason,
  resetsAt,
  onOpenChange,
  onUpgrade,
  onAskParent,
}: UpgradeModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <UpgradeBody
          reason={reason}
          resetsAt={resetsAt}
          onUpgrade={onUpgrade}
          onAskParent={onAskParent}
        />
      </DialogContent>
    </Dialog>
  );
}

function UpgradeBody({
  reason,
  resetsAt,
  onUpgrade,
  onAskParent,
}: Pick<UpgradeModalProps, "reason" | "resetsAt" | "onUpgrade" | "onAskParent">) {
  const [askingParent, setAskingParent] = useState(false);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (askingParent) {
    return (
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setSending(true);
          setMessage(null);
          const result = await onAskParent(email);
          setMessage(PARENT_LINK_MESSAGES[result]);
          setSending(false);
        }}
      >
        <DialogHeader>
          <DialogTitle>Ask a parent to pay</DialogTitle>
          <DialogDescription>
            We&apos;ll email your parent a secure link to start Premium.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="parent-email">Parent email</Label>
          <Input
            id="parent-email"
            type="email"
            required
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        {message && <p role="status">{message}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setAskingParent(false)}>
            Back
          </Button>
          <Button type="submit" disabled={sending}>
            Send
          </Button>
        </DialogFooter>
      </form>
    );
  }

  const resetTime = resetsAt
    ? new Date(resetsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : null;

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {reason === "DAILY_LIMIT"
            ? "You've used your 3 free help sessions today"
            : "This is a Premium feature"}
        </DialogTitle>
        <DialogDescription>
          {reason === "DAILY_LIMIT"
            ? `Your daily limit resets at ${resetTime ?? "midnight"}. Go Premium for unlimited help.`
            : "Upgrade to Premium to unlock it."}
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="outline" onClick={() => setAskingParent(true)}>
          Ask a parent to pay
        </Button>
        <Button onClick={onUpgrade}>Upgrade for $9.99/month</Button>
      </DialogFooter>
    </>
  );
}
