import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { handleGoogleCallback, REQUIRED_SCOPES, sealOAuthState, type CallbackDeps } from "@/lib/classroom/oauth";
import { fakeClassroomGateway, fakeClassroomRepo, type FakeClassroomGateway } from "@/lib/classroom/test-fakes";
import { openToken } from "@/lib/classroom/token-box";
import { GoogleError, type ClassroomGateway, type ClassroomRepo } from "@/lib/classroom/types";
import type { UserAccess } from "@/lib/auth/access";

const APP = "https://app.test";
const key = randomBytes(32);
const USER = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-06T12:00:00Z");
const STATE = "s".repeat(43);
const VERIFIER = "v".repeat(86);
const SETTINGS = `${APP}/settings/classroom`;

function cookieFor(over: Partial<{ userId: string; state: string; expiresAt: number }> = {}): string {
  return sealOAuthState(key, {
    userId: USER,
    state: STATE,
    codeVerifier: VERIFIER,
    expiresAt: NOW.getTime() + 600_000,
    ...over,
  });
}

function callbackUrl(params: Record<string, string>): URL {
  const u = new URL(`${APP}/api/google/callback`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u;
}

function setup(exchange: { refreshToken: string | null; scopes: string[] } = { refreshToken: "rt-1", scopes: [...REQUIRED_SCOPES] }) {
  const gateway = fakeClassroomGateway({ exchange });
  const { repo, state } = fakeClassroomRepo();
  const saveConnection = vi.spyOn(repo, "saveConnection");
  const getRepo = vi.fn(() => repo);
  const log = vi.fn<(code: string) => void>();
  const deps: CallbackDeps = { gateway, getRepo, tokenKey: key, appUrl: APP, log };
  return { deps, gateway, state, saveConnection, getRepo, log };
}

const calls = (g: FakeClassroomGateway, m: keyof ClassroomGateway) => g.calls.filter((c) => c.method === m);

describe("handleGoogleCallback", () => {
  test("success: seals the refresh token for the user, saves granted scopes, redirects connected", async () => {
    const t = setup();
    const r = await handleGoogleCallback(t.deps, {
      url: callbackUrl({ code: "auth-code", state: STATE }),
      cookie: cookieFor(),
      userId: USER,
      now: NOW,
    });
    expect(r).toEqual({ redirect: `${SETTINGS}?status=connected`, clearCookie: true });
    expect(calls(t.gateway, "exchangeCode")).toEqual([{ method: "exchangeCode", args: ["auth-code", VERIFIER] }]);
    expect(t.saveConnection).toHaveBeenCalledTimes(1);
    const [uid, sealed, scopes] = t.saveConnection.mock.calls[0];
    expect(uid).toBe(USER);
    expect(sealed).not.toContain("rt-1");
    expect(openToken(key, USER, sealed)).toBe("rt-1");
    expect(scopes).toEqual([...REQUIRED_SCOPES]);
    expect(t.state.connections.get(USER)?.status).toBe("active");
    expect(calls(t.gateway, "revoke")).toEqual([]);
  });

  test("access_denied redirects denied and exchanges nothing", async () => {
    const t = setup();
    const r = await handleGoogleCallback(t.deps, {
      url: callbackUrl({ error: "access_denied", state: STATE }),
      cookie: cookieFor(),
      userId: USER,
      now: NOW,
    });
    expect(r).toEqual({ redirect: `${SETTINGS}?status=denied`, clearCookie: true });
    expect(t.gateway.calls).toEqual([]);
    expect(t.saveConnection).not.toHaveBeenCalled();
  });

  test.each([
    ["no cookie", { cookie: null, state: STATE }],
    ["a mismatched state", { cookie: "valid", state: "t".repeat(43) }],
    ["no state", { cookie: "valid", state: null }],
  ] as const)("a forged access_denied with %s redirects error, not denied", async (_n, o) => {
    const t = setup();
    const params: Record<string, string> = { error: "access_denied" };
    if (o.state) params.state = o.state;
    const r = await handleGoogleCallback(t.deps, {
      url: callbackUrl(params),
      cookie: o.cookie === "valid" ? cookieFor() : null,
      userId: USER,
      now: NOW,
    });
    expect(r).toEqual({ redirect: `${SETTINGS}?status=error`, clearCookie: true });
    expect(t.gateway.calls).toEqual([]);
  });

  test("another Google error param redirects error", async () => {
    const t = setup();
    const r = await handleGoogleCallback(t.deps, {
      url: callbackUrl({ error: "server_error", state: STATE }),
      cookie: cookieFor(),
      userId: USER,
      now: NOW,
    });
    expect(r).toEqual({ redirect: `${SETTINGS}?status=error`, clearCookie: true });
    expect(t.gateway.calls).toEqual([]);
  });

  test("signed out redirects to login and saves nothing", async () => {
    const t = setup();
    const r = await handleGoogleCallback(t.deps, {
      url: callbackUrl({ code: "auth-code", state: STATE }),
      cookie: cookieFor(),
      userId: null,
      now: NOW,
    });
    expect(r).toEqual({ redirect: `${APP}/login?next=/settings/classroom`, clearCookie: true });
    expect(t.gateway.calls).toEqual([]);
    expect(t.getRepo).not.toHaveBeenCalled();
  });

  describe.each([
    ["a missing cookie", { cookie: null }],
    ["an unreadable cookie", { cookie: "v1.garbage" }],
    ["a cookie sealed with another key", { cookie: sealOAuthState(randomBytes(32), { userId: USER, state: STATE, codeVerifier: VERIFIER, expiresAt: NOW.getTime() + 600_000 }) }],
    ["an expired cookie", { cookie: cookieFor({ expiresAt: NOW.getTime() - 1 }) }],
    ["a cookie expiring exactly now", { cookie: cookieFor({ expiresAt: NOW.getTime() }) }],
    ["a mismatched state", { state: "t".repeat(43) }],
    ["a state of another length", { state: STATE + "x" }],
    ["a missing state", { state: null }],
    ["a different signed-in user", { userId: "22222222-2222-4222-8222-222222222222" }],
    ["a missing code", { code: null }],
  ] as const)("%s", (_name, over) => {
    test("redirects error, never exchanges, saves nothing", async () => {
      const t = setup();
      const o = over as { cookie?: string | null; state?: string | null; userId?: string; code?: string | null };
      const params: Record<string, string> = {};
      const code = "code" in o ? o.code : "auth-code";
      const state = "state" in o ? o.state : STATE;
      if (code) params.code = code;
      if (state) params.state = state;
      const r = await handleGoogleCallback(t.deps, {
        url: callbackUrl(params),
        cookie: "cookie" in o ? (o.cookie ?? null) : cookieFor(),
        userId: o.userId ?? USER,
        now: NOW,
      });
      expect(r).toEqual({ redirect: `${SETTINGS}?status=error`, clearCookie: true });
      expect(calls(t.gateway, "exchangeCode")).toEqual([]);
      expect(t.getRepo).not.toHaveBeenCalled();
    });
  });

  test("no refresh token redirects error and saves nothing", async () => {
    const t = setup({ refreshToken: null, scopes: [...REQUIRED_SCOPES] });
    const r = await handleGoogleCallback(t.deps, {
      url: callbackUrl({ code: "auth-code", state: STATE }),
      cookie: cookieFor(),
      userId: USER,
      now: NOW,
    });
    expect(r).toEqual({ redirect: `${SETTINGS}?status=error`, clearCookie: true });
    expect(t.saveConnection).not.toHaveBeenCalled();
  });

  test.each(REQUIRED_SCOPES.map((s) => [s]))("a grant missing %s revokes the token and redirects missing_scopes", async (missing) => {
    const t = setup({ refreshToken: "rt-1", scopes: REQUIRED_SCOPES.filter((s) => s !== missing) });
    const r = await handleGoogleCallback(t.deps, {
      url: callbackUrl({ code: "auth-code", state: STATE }),
      cookie: cookieFor(),
      userId: USER,
      now: NOW,
    });
    expect(r).toEqual({ redirect: `${SETTINGS}?status=missing_scopes`, clearCookie: true });
    expect(calls(t.gateway, "revoke")).toEqual([{ method: "revoke", args: ["rt-1"] }]);
    expect(t.saveConnection).not.toHaveBeenCalled();
  });

  test("missing scopes without a refresh token revokes nothing", async () => {
    const t = setup({ refreshToken: null, scopes: [REQUIRED_SCOPES[0]] });
    const r = await handleGoogleCallback(t.deps, {
      url: callbackUrl({ code: "auth-code", state: STATE }),
      cookie: cookieFor(),
      userId: USER,
      now: NOW,
    });
    expect(r.redirect).toBe(`${SETTINGS}?status=missing_scopes`);
    expect(calls(t.gateway, "revoke")).toEqual([]);
    expect(t.saveConnection).not.toHaveBeenCalled();
  });

  test("a GoogleError from exchangeCode redirects error and logs the code only", async () => {
    const t = setup();
    t.gateway.failWith("exchangeCode", new GoogleError("INVALID_GRANT"));
    const r = await handleGoogleCallback(t.deps, {
      url: callbackUrl({ code: "auth-code", state: STATE }),
      cookie: cookieFor(),
      userId: USER,
      now: NOW,
    });
    expect(r).toEqual({ redirect: `${SETTINGS}?status=error`, clearCookie: true });
    expect(t.log.mock.calls).toEqual([["INVALID_GRANT"]]);
    expect(t.saveConnection).not.toHaveBeenCalled();
  });

  test("a failed save revokes the new token, redirects error and logs the code only", async () => {
    const t = setup();
    t.saveConnection.mockRejectedValueOnce(Object.assign(new Error("db down rt-1"), { code: "08006" }));
    const r = await handleGoogleCallback(t.deps, {
      url: callbackUrl({ code: "auth-code", state: STATE }),
      cookie: cookieFor(),
      userId: USER,
      now: NOW,
    });
    expect(r).toEqual({ redirect: `${SETTINGS}?status=error`, clearCookie: true });
    expect(calls(t.gateway, "revoke")).toEqual([{ method: "revoke", args: ["rt-1"] }]);
    expect(t.log.mock.calls).toEqual([["08006"]]);
  });
});

// ---- Route adapter ----

const routeState = vi.hoisted(() => ({
  access: { kind: "signed_out" } as UserAccess,
  configured: true,
  gateway: null as ClassroomGateway | null,
  repo: null as ClassroomRepo | null,
}));

vi.mock("@/lib/env", () => ({ env: { APP_URL: "https://app.test" } }));
vi.mock("@/lib/supabase/server", () => ({
  getUserAccess: async () => {
    if (!routeState.access) throw new Error("auth outage");
    return routeState.access;
  },
  getCurrentUserId: async () => {
    throw new Error("routes must gate on getUserAccess");
  },
}));
vi.mock("@/lib/classroom/config", () => ({
  classroomConfig: () => (routeState.configured ? { clientId: "cid", clientSecret: "sec", tokenKey: key } : null),
}));
vi.mock("@/lib/classroom/server", () => ({
  getClassroomGateway: () => (routeState.configured ? routeState.gateway : null),
  getClassroomRepo: () => routeState.repo,
}));

describe("GET /api/google/callback", () => {
  let GET: (req: NextRequest) => Promise<Response>;
  beforeAll(async () => {
    ({ GET } = await import("./route"));
  });

  beforeEach(() => {
    routeState.access = { kind: "ok", userId: USER };
    routeState.configured = true;
    routeState.gateway = fakeClassroomGateway({ exchange: { refreshToken: "rt-1", scopes: [...REQUIRED_SCOPES] } });
    routeState.repo = fakeClassroomRepo().repo;
  });

  function request(params: Record<string, string>, cookie: string | null): NextRequest {
    const headers = new Headers();
    if (cookie !== null) headers.set("cookie", `gc_oauth=${cookie}`);
    return new NextRequest(callbackUrl(params), { headers });
  }

  function expectCleared(res: Response): void {
    const set = res.headers.get("set-cookie") ?? "";
    expect(set).toMatch(/gc_oauth=;/);
    expect(set).toMatch(/Path=\/api\/google\/callback/);
    expect(set).toMatch(/Max-Age=0/);
  }

  test("a valid callback saves the connection, redirects connected (302) and clears the cookie", async () => {
    const saveConnection = vi.spyOn(routeState.repo!, "saveConnection");
    const cookie = sealOAuthState(key, { userId: USER, state: STATE, codeVerifier: VERIFIER, expiresAt: Date.now() + 600_000 });
    const res = await GET(request({ code: "auth-code", state: STATE }, cookie));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`${SETTINGS}?status=connected`);
    expect(saveConnection).toHaveBeenCalledTimes(1);
    expectCleared(res);
  });

  test("a missing cookie redirects error and clears the cookie", async () => {
    const res = await GET(request({ code: "auth-code", state: STATE }, null));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`${SETTINGS}?status=error`);
    expectCleared(res);
  });

  test("signed out redirects to login and clears the cookie", async () => {
    routeState.access = { kind: "signed_out" };
    const res = await GET(request({ code: "auth-code", state: STATE }, "x"));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`${APP}/login?next=/settings/classroom`);
    expectCleared(res);
  });

  test("not onboarded redirects to onboarding, exchanges nothing, never touches the repo, clears the cookie", async () => {
    routeState.access = { kind: "not_onboarded", userId: USER };
    const gateway = routeState.gateway as FakeClassroomGateway;
    let repoReads = 0;
    const repo = routeState.repo!;
    routeState.repo = new Proxy(repo, {
      get(target, prop, recv) {
        repoReads++;
        return Reflect.get(target, prop, recv);
      },
    });
    const cookie = sealOAuthState(key, { userId: USER, state: STATE, codeVerifier: VERIFIER, expiresAt: Date.now() + 600_000 });
    const res = await GET(request({ code: "auth-code", state: STATE }, cookie));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`${APP}/onboarding`);
    expect(gateway.calls).toEqual([]);
    expect(repoReads).toBe(0);
    expectCleared(res);
  });

  test("an auth outage redirects error and clears the cookie", async () => {
    routeState.access = null as unknown as UserAccess; // makes the mock below throw
    const res = await GET(request({ code: "auth-code", state: STATE }, "x"));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`${SETTINGS}?status=error`);
    expectCleared(res);
  });

  test("not configured redirects unavailable and clears the cookie", async () => {
    routeState.configured = false;
    const res = await GET(request({ code: "auth-code", state: STATE }, "x"));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`${SETTINGS}?status=unavailable`);
    expectCleared(res);
  });
});
