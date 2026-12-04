import { createHash } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";
import { memorySender, type MemorySender } from "@/lib/email/sender";
import {
  onParentCheckoutCompleted,
  openParentManage,
  redeemParentPayLink,
  requestParentPayLink,
  studentNameForEmail,
} from "./parent-links";
import { makeFakeBilling, type FakeBilling } from "./test-fakes";

const sha256hex = (s: string) => createHash("sha256").update(s).digest("hex");
const NOW = new Date("2026-12-03T12:00:00Z");
const APP = "https://app.test";

let f: FakeBilling;
let mail: MemorySender;
let now: Date;
let d: Parameters<typeof requestParentPayLink>[0] &
  Parameters<typeof redeemParentPayLink>[0] &
  Parameters<typeof openParentManage>[0] &
  Parameters<typeof onParentCheckoutCompleted>[0];

beforeEach(() => {
  now = NOW;
  f = makeFakeBilling(() => now);
  mail = memorySender();
  d = {
    repo: f.repo,
    gateway: f.gateway,
    email: mail,
    appUrl: APP,
    now: () => now,
    studentName: "Sam",
    priceId: "price_1",
    log: () => {},
  };
});

async function sentToken(): Promise<string> {
  await requestParentPayLink(d, { userId: "u1", parentEmail: "mom@x.com" });
  return mail.sent[0].text.match(/\/pay\/([A-Za-z0-9_-]{43})/)![1];
}

test("sends an email with a /pay/ link and stores only the token hash", async () => {
  const r = await requestParentPayLink(d, { userId: "u1", parentEmail: "mom@x.com" });
  expect(r).toEqual({ kind: "sent" });
  const msg = mail.sent[0];
  expect(msg.to).toBe("mom@x.com");
  expect(msg.subject).toBe("A student asked you to pay for Study App Premium");
  expect(msg.text).toContain("Sam asked you to pay for Study App Premium.");
  expect(msg.text).toContain("$9.99");
  expect(msg.text).toContain(`${APP}/pay/`);
  const token = msg.text.match(/\/pay\/([A-Za-z0-9_-]{43})/)![1];
  expect(f.state.parentLinks[0].tokenHash).toBe(sha256hex(token));
  expect(JSON.stringify(f.state.parentLinks)).not.toContain(token);
  expect(f.state.parentLinks[0].kind).toBe("pay");
  expect(f.state.parentLinks[0].expiresAt.toISOString()).toBe("2026-12-10T12:00:00.000Z");
});

test.each(["Sam", "  Sam  ", "Zoë", "José María", "O'Brien", "Mary-Jane", "李小龙", "Nguyễn Văn An", "A".repeat(40)])(
  "studentNameForEmail accepts plain names: %s",
  (name) => {
    expect(studentNameForEmail(name)).toBe(name.trim());
  },
);

test.each([
  ["a URL", "evil.com/login"],
  ["a URL with scheme", "https://evil.example"],
  ["a dot", "Sam.Jones"],
  ["an @", "pay@evil"],
  ["a slash", "Sam/Jo"],
  ["digits", "Sam 2"],
  ["too long", "A".repeat(41)],
  ["empty", ""],
  ["whitespace only", "   "],
  ["a control character", "Sam\nPay now"],
  ["not a string", null],
])("studentNameForEmail rejects %s and falls back to 'Your student'", (_label, name) => {
  expect(studentNameForEmail(name)).toBe("Your student");
});

test("an unsafe display name never reaches the email; the fallback is used", async () => {
  await requestParentPayLink({ ...d, studentName: "Visit evil.com to pay" }, { userId: "u1", parentEmail: "mom@x.com" });
  const msg = mail.sent[0];
  expect(msg.subject).toBe("A student asked you to pay for Study App Premium");
  expect(msg.text).not.toContain("evil.com");
  expect(msg.text).toContain("Your student asked you to pay for Study App Premium.");
});

test("invalid email rejected, nothing sent", async () => {
  expect((await requestParentPayLink(d, { userId: "u1", parentEmail: "nope" })).kind).toBe("invalid_email");
  expect(mail.sent).toHaveLength(0);
});

test("4th link in a day is rate limited; the window rolls", async () => {
  for (let i = 0; i < 3; i++) await requestParentPayLink(d, { userId: "u1", parentEmail: `p${i}@x.com` });
  expect(await requestParentPayLink(d, { userId: "u1", parentEmail: "p4@x.com" })).toEqual({ kind: "rate_limited" });
  expect(mail.sent).toHaveLength(3);
  now = new Date(NOW.getTime() + 24 * 3600_000 + 1000);
  expect(await requestParentPayLink(d, { userId: "u1", parentEmail: "p4@x.com" })).toEqual({ kind: "sent" });
});

test("manage links do not count toward the pay-link limit; other users are independent", async () => {
  await f.repo.createParentLink({ userId: "u1", kind: "manage", tokenHash: "m", parentEmail: "a@b.com", expiresAt: NOW });
  for (let i = 0; i < 3; i++) expect((await requestParentPayLink(d, { userId: "u1", parentEmail: "a@b.com" })).kind).toBe("sent");
  expect((await requestParentPayLink(d, { userId: "u2", parentEmail: "a@b.com" })).kind).toBe("sent");
});

test("already premium student cannot send a pay link", async () => {
  f.state.subs.set("u1", { status: "active" });
  expect(await requestParentPayLink(d, { userId: "u1", parentEmail: "mom@x.com" })).toEqual({ kind: "already_premium" });
  expect(mail.sent).toHaveLength(0);
  expect(f.state.parentLinks).toHaveLength(0);
});

test("redeem valid link → checkout with parent as payer", async () => {
  const token = await sentToken();
  expect(await redeemParentPayLink(d, token)).toMatchObject({ kind: "redirect" });
  expect(f.state.checkoutSessions[0].metadata).toEqual({ parent_link_id: f.state.parentLinks[0].id });
  expect(f.state.checkoutSessions[0].userId).toBe("u1");
  expect(f.state.customers[0].email).toBe("mom@x.com");
});

test("redeem can be opened again if the parent abandoned checkout", async () => {
  const token = await sentToken();
  expect((await redeemParentPayLink(d, token)).kind).toBe("redirect");
  expect((await redeemParentPayLink(d, token)).kind).toBe("redirect");
  expect(f.state.checkoutSessions).toHaveLength(2);
});

test("redeem after 7 days → expired; exactly at expiry → expired", async () => {
  const token = await sentToken();
  now = new Date("2026-12-10T12:00:00Z");
  expect((await redeemParentPayLink(d, token)).kind).toBe("expired");
  now = new Date("2026-12-10T12:00:01Z");
  expect((await redeemParentPayLink(d, token)).kind).toBe("expired");
  expect(f.state.checkoutSessions).toHaveLength(0);
});

test("redeem after payment → used", async () => {
  const token = await sentToken();
  await f.repo.markParentLinkUsed(f.state.parentLinks[0].id, NOW);
  expect((await redeemParentPayLink(d, token)).kind).toBe("used");
});

test("redeem when student became premium meanwhile → already_premium, no session", async () => {
  const token = await sentToken();
  f.state.subs.set("u1", { status: "trialing" });
  expect((await redeemParentPayLink(d, token)).kind).toBe("already_premium");
  expect(f.state.checkoutSessions).toHaveLength(0);
});

test("redeem unknown token → invalid", async () => {
  expect((await redeemParentPayLink(d, "x".repeat(43))).kind).toBe("invalid");
  expect((await redeemParentPayLink(d, "")).kind).toBe("invalid");
});

test("checkout completion records payer, emails a manage link once, marks the pay link used", async () => {
  await sentToken();
  const id = f.state.parentLinks[0].id;
  const cb = onParentCheckoutCompleted(d);
  await cb({ parentLinkId: id, userId: "u1" });
  await cb({ parentLinkId: id, userId: "u1" });
  expect(f.state.subs.get("u1")!.payerEmail).toBe("mom@x.com");
  const manage = mail.sent.filter((m) => m.text.includes("/pay/manage/"));
  expect(manage).toHaveLength(1);
  expect(manage[0].to).toBe("mom@x.com");
  expect(manage[0].subject).toBe("Your Study App Premium receipt and management link");
  expect(f.state.parentLinks[0].usedAt).toEqual(NOW);
  expect(f.state.parentLinks.filter((l) => l.kind === "manage")).toHaveLength(1);
  expect(f.state.parentLinks.find((l) => l.kind === "manage")!.expiresAt.toISOString()).toBe(
    new Date(NOW.getTime() + 400 * 86400_000).toISOString(),
  );
});

test("a failure before the email makes the retry send it exactly once", async () => {
  await sentToken();
  const id = f.state.parentLinks[0].id;
  const orig = mail.send.bind(mail);
  let fail = true;
  vi.spyOn(mail, "send").mockImplementation(async (m) => {
    if (fail) throw new Error("resend down");
    return orig(m);
  });
  const cb = onParentCheckoutCompleted(d);
  await expect(cb({ parentLinkId: id, userId: "u1" })).rejects.toThrow();
  expect(f.state.parentLinks[0].usedAt).toBeNull(); // not marked, so the retry is not skipped
  fail = false;
  await cb({ parentLinkId: id, userId: "u1" });
  await cb({ parentLinkId: id, userId: "u1" });
  expect(mail.sent.filter((m) => m.text.includes("/pay/manage/"))).toHaveLength(1);
});

test("a parentLinkId belonging to a different user does nothing", async () => {
  await sentToken();
  const id = f.state.parentLinks[0].id;
  const log = vi.fn();
  await onParentCheckoutCompleted({ ...d, log })({ parentLinkId: id, userId: "u2" });
  expect(f.state.subs.get("u2")).toBeUndefined();
  expect(f.state.parentLinks[0].usedAt).toBeNull();
  expect(mail.sent).toHaveLength(1);
  expect(log).toHaveBeenCalled();
  expect(JSON.stringify(log.mock.calls)).not.toContain("mom@x.com");
});

test("unknown or manage-kind parentLinkId does nothing", async () => {
  const m = await f.repo.createParentLink({ userId: "u1", kind: "manage", tokenHash: "m", parentEmail: "a@b.com", expiresAt: NOW });
  const cb = onParentCheckoutCompleted(d);
  await cb({ parentLinkId: "nope", userId: "u1" });
  await cb({ parentLinkId: m, userId: "u1" });
  expect(mail.sent).toHaveLength(0);
});

async function manageToken(): Promise<string> {
  await sentToken();
  await onParentCheckoutCompleted(d)({ parentLinkId: f.state.parentLinks[0].id, userId: "u1" });
  return mail.sent.find((m) => m.text.includes("/pay/manage/"))!.text.match(/\/pay\/manage\/([A-Za-z0-9_-]{43})/)![1];
}

test("manage link opens the portal; reusable until it expires", async () => {
  f.state.subs.set("u1", { stripeCustomerId: "cus_9" });
  const t = await manageToken();
  expect(await openParentManage(d, t)).toEqual({ url: "https://portal.stripe.test/cus_9" });
  expect(await openParentManage(d, t)).toEqual({ url: "https://portal.stripe.test/cus_9" });
  now = new Date(NOW.getTime() + 401 * 86400_000);
  expect(await openParentManage(d, t)).toEqual({ kind: "invalid" });
});

test("pay token used as manage token → invalid, and manage token used as pay token → invalid", async () => {
  f.state.subs.set("u1", { stripeCustomerId: "cus_9" });
  const payToken = await sentToken();
  expect(await openParentManage(d, payToken)).toEqual({ kind: "invalid" });
  await onParentCheckoutCompleted(d)({ parentLinkId: f.state.parentLinks[0].id, userId: "u1" });
  const manage = mail.sent.find((m) => m.text.includes("/pay/manage/"))!.text.match(/\/pay\/manage\/([A-Za-z0-9_-]{43})/)![1];
  expect((await redeemParentPayLink(d, manage)).kind).toBe("invalid");
  expect(await openParentManage(d, "garbage")).toEqual({ kind: "invalid" });
});

test("manage link for a user with no customer → invalid", async () => {
  const t = await manageToken();
  expect(await openParentManage(d, t)).toEqual({ kind: "invalid" });
});

test("emails never contain the other token type", async () => {
  await sentToken();
  expect(mail.sent[0].text).not.toContain("/pay/manage/");
});

test("5 concurrent requests yield exactly 3 sent and 2 rate limited", async () => {
  const rs = await Promise.all(
    Array.from({ length: 5 }, (_, i) => requestParentPayLink(d, { userId: "u1", parentEmail: `p${i}@x.com` })),
  );
  expect(rs.filter((r) => r.kind === "sent")).toHaveLength(3);
  expect(rs.filter((r) => r.kind === "rate_limited")).toHaveLength(2);
  expect(mail.sent).toHaveLength(3);
  expect(f.state.parentLinks.filter((l) => l.kind === "pay")).toHaveLength(3);
});
