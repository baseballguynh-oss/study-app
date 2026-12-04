import { withAiGate } from "./with-ai-gate";
import { fakeRepo } from "./test-fakes";

const req = () => new Request("http://x/api", { method: "POST" });
const ok = async () => ({ kind: "ok", userId: "u" }) as const;
const okHandler = () => vi.fn(async () => new Response("done"));

test("signed out: 401 SIGNED_OUT and handler not called", async () => {
  const handler = okHandler();
  const repo = fakeRepo({});
  const res = await withAiGate("study_guide", handler, {
    deps: { getAccess: async () => ({ kind: "signed_out" }), repo },
  })(req());
  expect(res.status).toBe(401);
  expect(await res.json()).toEqual({ code: "SIGNED_OUT" });
  expect(handler).not.toHaveBeenCalled();
});

test("not onboarded: 403 ONBOARDING_REQUIRED, handler and repo not called", async () => {
  const handler = okHandler();
  const repo = fakeRepo({ premium: true });
  const res = await withAiGate("help", handler, {
    getThreadId: async () => "t",
    deps: { getAccess: async () => ({ kind: "not_onboarded", userId: "u" }), repo },
  })(req());
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ code: "ONBOARDING_REQUIRED" });
  expect(handler).not.toHaveBeenCalled();
  expect(repo.calls.consumeHelpUse).toBe(0);
  expect(repo.calls.isPremium).toBe(0);
});

test("gate denies: returns 402 JSON body exactly, handler not called", async () => {
  const handler = okHandler();
  const res = await withAiGate("study_guide", handler, { deps: { getAccess: ok, repo: fakeRepo({}) } })(req());
  expect(res.status).toBe(402);
  expect(await res.json()).toEqual({ code: "UPGRADE_REQUIRED", reason: "PREMIUM_FEATURE" });
  expect(handler).not.toHaveBeenCalled();
});

test("fair-use: returns 429 body, handler not called", async () => {
  const handler = okHandler();
  const res = await withAiGate("study_guide", handler, {
    deps: { getAccess: ok, repo: fakeRepo({ premium: true, messagesToday: 200 }) },
  })(req());
  expect(res.status).toBe(429);
  expect((await res.json()).code).toBe("FAIR_USE_LIMIT");
  expect(handler).not.toHaveBeenCalled();
});

test("gate allows: handler gets userId and gate result", async () => {
  const handler = okHandler();
  const request = req();
  const res = await withAiGate("study_guide", handler, {
    deps: { getAccess: ok, repo: fakeRepo({ premium: true }) },
  })(request);
  expect(await res.text()).toBe("done");
  expect(handler).toHaveBeenCalledWith(request, {
    userId: "u",
    gate: { ok: true, premium: true, charged: false, remaining: null },
  });
});

test("metered feature reads thread id via getThreadId", async () => {
  const handler = okHandler();
  const repo = fakeRepo({ usesLeft: 3 });
  await withAiGate("help", handler, {
    getThreadId: async () => "thread-9",
    deps: { getAccess: ok, repo },
  })(req());
  expect(repo.consumed).toEqual([{ userId: "u", threadId: "thread-9" }]);
  expect(handler).toHaveBeenCalledTimes(1);
});

test("gate throws (DB down): 503 GATE_UNAVAILABLE, handler not called", async () => {
  const handler = okHandler();
  const repo = fakeRepo({});
  repo.isPremium = async () => {
    throw new Error("db down");
  };
  const res = await withAiGate("help", handler, {
    getThreadId: async () => "t",
    deps: { getAccess: ok, repo },
  })(req());
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ code: "GATE_UNAVAILABLE" });
  expect(handler).not.toHaveBeenCalled();
});

test("handler errors are not swallowed as gate failures", async () => {
  const handler = vi.fn(async () => {
    throw new Error("boom");
  });
  await expect(
    withAiGate("study_guide", handler, { deps: { getAccess: ok, repo: fakeRepo({ premium: true }) } })(req()),
  ).rejects.toThrow("boom");
});

test("getAccess throws (auth outage): 503 GATE_UNAVAILABLE, handler and repo not called", async () => {
  const handler = okHandler();
  const repo = fakeRepo({ premium: true });
  const res = await withAiGate("help", handler, {
    getThreadId: async () => "t",
    deps: {
      getAccess: async () => {
        throw new Error("auth down");
      },
      repo,
    },
  })(req());
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ code: "GATE_UNAVAILABLE" });
  expect(handler).not.toHaveBeenCalled();
  expect(repo.calls.isPremium + repo.calls.consumeHelpUse + repo.calls.aiMessagesToday).toBe(0);
});

test("gate failure is logged with the feature and error name only", async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const repo = fakeRepo({});
    repo.isPremium = async () => {
      throw new SyntaxError("row for mom@example.com token abc");
    };
    const res = await withAiGate("help", okHandler(), { getThreadId: async () => "t", deps: { getAccess: ok, repo } })(
      req(),
    );
    expect(res.status).toBe(503);
    expect(spy.mock.calls).toEqual([["[route-error]", { feature: "help", name: "SyntaxError" }]]);
  } finally {
    spy.mockRestore();
  }
});

test("Next.js control-flow errors from the access check are rethrown, not logged", async () => {
  const { redirect } = await import("next/navigation");
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(
      withAiGate("help", okHandler(), { deps: { getAccess: async () => redirect("/login"), repo: fakeRepo({}) } })(
        req(),
      ),
    ).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") });
    expect(spy).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});
