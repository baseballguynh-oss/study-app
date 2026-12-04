import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { EmailSender } from "@/lib/email/sender";
import { startCheckout, type CheckoutResult } from "./checkout";
import { isPremiumStatus } from "./entitlement";
import { openPortal, type PortalDeps } from "./portal";
import type { BillingRepo, CheckoutDeps } from "./types";

export const PARENT_PAY_LINK_TTL_DAYS = 7;
export const PARENT_LINKS_PER_DAY = 3;
export const MANAGE_LINK_TTL_DAYS = 400;

const DAY_MS = 86_400_000;
const emailSchema = z.string().trim().max(254).email();

type Log = (msg: string, data?: object) => void;

export const PARENT_EMAIL_SUBJECT = "A student asked you to pay for Study App Premium";
const FALLBACK_STUDENT_NAME = "Your student";
// Letters, combining marks, apostrophe, space and hyphen only: no dots, @, slashes or digits, so a display name
// cannot carry a URL, an email address or a phone number into an email sent to an arbitrary inbox.
const EMAIL_SAFE_NAME = /^[\p{L}\p{M}' -]{1,40}$/u;

/** The student's name as it may appear in a parent email body, or "Your student" if it is not a plain name. */
export function studentNameForEmail(v: unknown): string {
  if (typeof v !== "string") return FALLBACK_STUDENT_NAME;
  const name = v.trim();
  return EMAIL_SAFE_NAME.test(name) ? name : FALLBACK_STUDENT_NAME;
}

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export type RequestDeps = {
  repo: BillingRepo;
  email: EmailSender;
  appUrl: string;
  now: () => Date;
  /** Must come from the profile, never the request. Passed through studentNameForEmail before use. */
  studentName: string;
};

export type RequestResult =
  | { kind: "sent" }
  | { kind: "rate_limited" }
  | { kind: "already_premium" }
  | { kind: "invalid_email" };

export async function requestParentPayLink(
  deps: RequestDeps,
  a: { userId: string; parentEmail: string },
): Promise<RequestResult> {
  const parsed = emailSchema.safeParse(a.parentEmail);
  if (!parsed.success) return { kind: "invalid_email" };
  const parentEmail = parsed.data;
  const { repo, now } = deps;

  const sub = await repo.getSubscription(a.userId);
  if (isPremiumStatus(sub?.status)) return { kind: "already_premium" };

  const t = now();
  const token = newToken();
  const id = await repo.createPayLinkIfAllowed({
    userId: a.userId,
    tokenHash: hashToken(token),
    parentEmail,
    expiresAt: new Date(t.getTime() + PARENT_PAY_LINK_TTL_DAYS * DAY_MS),
    since: new Date(t.getTime() - DAY_MS),
    limit: PARENT_LINKS_PER_DAY,
  });
  if (id === null) return { kind: "rate_limited" };
  const studentName = studentNameForEmail(deps.studentName);
  await deps.email.send({
    to: parentEmail,
    subject: PARENT_EMAIL_SUBJECT,
    text: [
      `${studentName} asked you to pay for Study App Premium.`,
      "",
      "Premium is $9.99 per month and you can cancel anytime. You don't need to create an account.",
      "",
      `Pay here: ${deps.appUrl}/pay/${token}`,
      "",
      `This link works for ${PARENT_PAY_LINK_TTL_DAYS} days. If you weren't expecting this, you can ignore this email.`,
    ].join("\n"),
  });
  return { kind: "sent" };
}

export type RedeemResult =
  | CheckoutResult
  | { kind: "expired" }
  | { kind: "used" }
  | { kind: "invalid" };

/** A pay link may be opened repeatedly (abandoned checkout) until it is paid or expires. */
export async function redeemParentPayLink(
  deps: CheckoutDeps & { now: () => Date },
  token: string,
): Promise<RedeemResult> {
  if (!token) return { kind: "invalid" };
  const link = await deps.repo.findParentLinkByHash(hashToken(token));
  if (!link || link.kind !== "pay") return { kind: "invalid" };
  if (link.usedAt) return { kind: "used" };
  if (link.expiresAt.getTime() <= deps.now().getTime()) return { kind: "expired" };
  return startCheckout(deps, {
    userId: link.userId,
    email: link.parentEmail,
    payer: { email: link.parentEmail, parentLinkId: link.id },
  });
}

/**
 * Webhook callback for a completed parent checkout. Must be safe to run any number of times: the webhook
 * handler releases its claim and Stripe retries when this throws.
 *
 * Order: payer email, manage link, send email, then mark the pay link used. A link already marked used is
 * skipped, so duplicates after success send nothing. A failure before the send leaves the link unmarked, so
 * the retry sends exactly once. The only gap is a crash after the send but before the mark: the retry then
 * sends one more manage email (at most once more; each carries its own valid manage link).
 */
export function onParentCheckoutCompleted(deps: {
  repo: BillingRepo;
  email: EmailSender;
  appUrl: string;
  now: () => Date;
  log?: Log;
}): (a: { parentLinkId: string; userId: string }) => Promise<void> {
  return async ({ parentLinkId, userId }) => {
    const { repo } = deps;
    const link = await repo.getParentLink(parentLinkId);
    if (!link || link.kind !== "pay" || link.userId !== userId) {
      deps.log?.("parent_link_mismatch", { parentLinkId, found: link !== null });
      return;
    }
    if (link.usedAt) return;

    await repo.setPayerEmail(userId, link.parentEmail);
    const token = newToken();
    await repo.createParentLink({
      userId,
      kind: "manage",
      tokenHash: hashToken(token),
      parentEmail: link.parentEmail,
      expiresAt: new Date(deps.now().getTime() + MANAGE_LINK_TTL_DAYS * DAY_MS),
    });
    await deps.email.send({
      to: link.parentEmail,
      subject: "Your Study App Premium receipt and management link",
      text: [
        "Thank you! Study App Premium is now active for your student ($9.99 per month).",
        "",
        "Stripe emails your receipts. To update your payment method, view invoices or cancel anytime, use this private link:",
        `${deps.appUrl}/pay/manage/${token}`,
        "",
        "Keep this email: anyone with the link can manage the subscription.",
      ].join("\n"),
    });
    if (!(await repo.markParentLinkUsed(parentLinkId, deps.now()))) {
      deps.log?.("parent_link_already_marked", { parentLinkId });
    }
  };
}

export async function openParentManage(
  deps: PortalDeps & { now: () => Date },
  token: string,
): Promise<{ url: string } | { kind: "invalid" }> {
  if (!token) return { kind: "invalid" };
  const link = await deps.repo.findParentLinkByHash(hashToken(token));
  if (!link || link.kind !== "manage" || link.expiresAt.getTime() <= deps.now().getTime()) return { kind: "invalid" };
  const r = await openPortal(deps, link.userId);
  return "url" in r ? r : { kind: "invalid" };
}
