"use client";

import { useRef, useState } from "react";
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
import {
  FREE_DAILY_HELP_USES,
  FREE_SESSION_MESSAGES,
} from "@/lib/paywall/features";
import type { UpgradeRequiredBody } from "@/lib/paywall/types";

export type ParentLinkResult =
  | "sent"
  | "rate_limited"
  | "already_premium"
  | "error";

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
  onUpgrade: () => void | Promise<void>;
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
}: Pick<
  UpgradeModalProps,
  "reason" | "resetsAt" | "onUpgrade" | "onAskParent"
>) {
  const [askingParent, setAskingParent] = useState(false);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [upgrading, setUpgrading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Refs close the gap before React re-renders the disabled state (double-click).
  const sendingRef = useRef(false);
  const upgradingRef = useRef(false);

  async function upgrade() {
    if (upgradingRef.current) return;
    upgradingRef.current = true;
    setUpgrading(true);
    try {
      await onUpgrade();
    } catch {
      // the caller reports its own errors; just re-enable the button
    } finally {
      upgradingRef.current = false;
      setUpgrading(false);
    }
  }

  if (askingParent) {
    return (
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (sendingRef.current) return;
          sendingRef.current = true;
          setSending(true);
          setMessage(null);
          try {
            const result = await onAskParent(email);
            setMessage(PARENT_LINK_MESSAGES[result]);
          } catch {
            setMessage(PARENT_LINK_MESSAGES.error);
          } finally {
            sendingRef.current = false;
            setSending(false);
          }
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
        <p role="status">{message}</p>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => setAskingParent(false)}
          >
            Back
          </Button>
          <Button type="submit" disabled={sending}>
            {sending ? "Sending\u2026" : "Send"}
          </Button>
        </DialogFooter>
      </form>
    );
  }

  const resetDate = resetsAt ? new Date(resetsAt) : null;
  const resetTime =
    resetDate && !Number.isNaN(resetDate.getTime())
      ? resetDate.toLocaleString([], {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })
      : null;

  const title =
    reason === "DAILY_LIMIT"
      ? `You've used your ${FREE_DAILY_HELP_USES} free help sessions today`
      : reason === "SESSION_LIMIT"
        ? "This chat is full for today"
        : "This is a Premium feature";
  const description =
    reason === "DAILY_LIMIT"
      ? `${resetTime ? `Your daily limit resets at ${resetTime}. ` : ""}Go Premium for unlimited help.`
      : reason === "SESSION_LIMIT"
        ? `Free help chats hold up to ${FREE_SESSION_MESSAGES} of your messages a day. Come back tomorrow to keep going, or go Premium for unlimited help.`
        : "Upgrade to Premium to unlock it.";

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button
          variant="outline"
          disabled={upgrading}
          onClick={() => setAskingParent(true)}
        >
          Ask a parent to pay
        </Button>
        <Button disabled={upgrading} onClick={upgrade}>
          {upgrading ? "Opening checkout\u2026" : "Upgrade for $9.99/month"}
        </Button>
      </DialogFooter>
    </>
  );
}
