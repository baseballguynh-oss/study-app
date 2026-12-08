import { gateAi } from "./gate";
import { fakeRepo } from "./test-fakes";

test("free user with uses left: help allowed and charged", async () => {
  expect(await gateAi(fakeRepo({ usesLeft: 3 }), { userId: "u", feature: "help", threadId: "t" })).toEqual({
    ok: true,
    premium: false,
    charged: true,
    remaining: 2,
  });
});

test("free user out of uses: 402 DAILY_LIMIT with resetsAt", async () => {
  const r = await gateAi(fakeRepo({ usesLeft: 0 }), { userId: "u", feature: "help", threadId: "t" });
  expect(r).toEqual({
    ok: false,
    status: 402,
    body: { code: "UPGRADE_REQUIRED", reason: "DAILY_LIMIT", resetsAt: expect.any(String) },
  });
});

test("daily limit resetsAt is the next UTC midnight as ISO string", async () => {
  const r = await gateAi(fakeRepo({ usesLeft: 0 }), {
    userId: "u",
    feature: "help",
    threadId: "t",
    now: new Date("2026-12-03T10:00:00Z"),
  });
  expect(r).toMatchObject({ body: { resetsAt: "2026-12-04T00:00:00.000Z" } });
});

test.each(["notes_generation", "study_guide"] as const)(
  "free user, %s: 402 PREMIUM_FEATURE and no use consumed",
  async (f) => {
    const repo = fakeRepo({ usesLeft: 3 });
    expect(await gateAi(repo, { userId: "u", feature: f })).toEqual({
      ok: false,
      status: 402,
      body: { code: "UPGRADE_REQUIRED", reason: "PREMIUM_FEATURE" },
    });
    expect(repo.calls.consumeHelpUse).toBe(0);
  },
);

test("premium: premium features allowed", async () => {
  expect(await gateAi(fakeRepo({ premium: true }), { userId: "u", feature: "study_guide" })).toMatchObject({
    ok: true,
    premium: true,
  });
});

test("premium help: allowed, not charged, no remaining", async () => {
  expect(
    await gateAi(fakeRepo({ premium: true }), { userId: "u", feature: "help", threadId: "t" }),
  ).toEqual({ ok: true, premium: true, charged: false, remaining: null });
});

test("premium at 199 messages today is still allowed", async () => {
  const r = await gateAi(fakeRepo({ premium: true, messagesToday: 199 }), {
    userId: "u",
    feature: "help",
    threadId: "t",
  });
  expect(r.ok).toBe(true);
});

test("premium at 200 messages today: 429 FAIR_USE_LIMIT (not the upgrade modal)", async () => {
  const r = await gateAi(fakeRepo({ premium: true, messagesToday: 200 }), {
    userId: "u",
    feature: "help",
    threadId: "t",
  });
  expect(r).toMatchObject({ ok: false, status: 429, body: { code: "FAIR_USE_LIMIT" } });
});

test("help without threadId is a programming error", async () => {
  await expect(gateAi(fakeRepo({}), { userId: "u", feature: "help" })).rejects.toThrow(/threadId/);
});

test("repo errors propagate (never fail open)", async () => {
  const repo = fakeRepo({});
  repo.isPremium = async () => {
    throw new Error("db down");
  };
  await expect(gateAi(repo, { userId: "u", feature: "help", threadId: "t" })).rejects.toThrow("db down");
});

test("same thread twice: second call is not charged", async () => {
  const repo = fakeRepo({ usesLeft: 3 });
  const args = { userId: "u", feature: "help", threadId: "t" } as const;
  expect(await gateAi(repo, args)).toEqual({ ok: true, premium: false, charged: true, remaining: 2 });
  expect(await gateAi(repo, args)).toEqual({ ok: true, premium: false, charged: false, remaining: 2 });
});

test("0 left but the thread was already charged: allowed", async () => {
  const repo = fakeRepo({ usesLeft: 1 });
  const args = { userId: "u", feature: "help", threadId: "t" } as const;
  await gateAi(repo, args);
  expect(await gateAi(repo, args)).toEqual({ ok: true, premium: false, charged: false, remaining: 0 });
  expect((await gateAi(repo, { ...args, threadId: "other" })).ok).toBe(false);
});

test("fakeRepo resetsAt option is returned", async () => {
  const resetsAt = new Date("2026-12-04T08:00:00Z");
  const r = await gateAi(fakeRepo({ usesLeft: 0, resetsAt }), { userId: "u", feature: "help", threadId: "t" });
  expect(r).toMatchObject({ body: { resetsAt: "2026-12-04T08:00:00.000Z" } });
});

test("free user at 15 session messages gets SESSION_LIMIT and is not charged", async () => {
  const repo = fakeRepo({ usesLeft: 3, sessionMessages: 15 });
  const r = await gateAi(repo, { userId: "u", feature: "help", threadId: "t" });
  expect(r).toEqual({ ok: false, status: 402, body: { code: "UPGRADE_REQUIRED", reason: "SESSION_LIMIT" } });
  expect(repo.calls.consumeHelpUse).toBe(0);
});

test("14 messages still passes", async () => {
  const r = await gateAi(fakeRepo({ usesLeft: 3, sessionMessages: 14 }), { userId: "u", feature: "help", threadId: "t" });
  expect(r.ok).toBe(true);
});

test("premium skips the session cap", async () => {
  const repo = fakeRepo({ premium: true, sessionMessages: 40 });
  const r = await gateAi(repo, { userId: "u", feature: "help", threadId: "t" });
  expect(r).toMatchObject({ ok: true, premium: true });
  expect(repo.calls.helpSessionMessages).toBe(0);
});

test("fair-use 429 resetsAt is the next UTC midnight of now", async () => {
  const r = await gateAi(fakeRepo({ premium: true, messagesToday: 200, resetsAt: new Date("2030-01-01T00:00:00Z") }), {
    userId: "u",
    feature: "help",
    threadId: "t",
    now: new Date("2026-12-07T15:00:00Z"),
  });
  expect(r).toMatchObject({ status: 429, body: { resetsAt: "2026-12-08T00:00:00.000Z" } });
});
