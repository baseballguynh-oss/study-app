import { randomBytes } from "node:crypto";
import { openOAuthState } from "@/lib/classroom/oauth";
import type { UserAccess } from "@/lib/auth/access";
import { GET } from "./route";

const key = randomBytes(32);
const USER = "11111111-1111-4111-8111-111111111111";
const state = vi.hoisted(() => ({
  access: { kind: "signed_out" } as UserAccess | null,
  configured: true,
  appUrl: "https://app.test",
}));

vi.mock("@/lib/env", () => ({
  env: {
    get APP_URL() {
      return state.appUrl;
    },
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  getUserAccess: async () => {
    if (!state.access) throw new Error("auth outage");
    return state.access;
  },
  getCurrentUserId: async () => {
    throw new Error("routes must gate on getUserAccess");
  },
}));
vi.mock("@/lib/classroom/config", () => ({
  classroomConfig: () => (state.configured ? { clientId: "cid", clientSecret: "sec", tokenKey: key } : null),
}));

beforeEach(() => {
  state.access = { kind: "ok", userId: USER };
  state.configured = true;
  state.appUrl = "https://app.test";
});

function cookieValue(res: Response): string {
  const m = /gc_oauth=([^;]*)/.exec(res.headers.get("set-cookie") ?? "");
  return m ? decodeURIComponent(m[1]) : "";
}

test("signed out redirects to login (302) and sets no cookie", async () => {
  state.access = { kind: "signed_out" };
  const res = await GET();
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toBe("https://app.test/login?next=/settings/classroom");
  expect(res.headers.get("set-cookie")).toBeNull();
});

test("not onboarded redirects to onboarding (302) and sets no cookie", async () => {
  state.access = { kind: "not_onboarded", userId: USER };
  const res = await GET();
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toBe("https://app.test/onboarding");
  expect(res.headers.get("set-cookie")).toBeNull();
});

test("an auth outage redirects to error (302) and sets no cookie", async () => {
  state.access = null;
  const res = await GET();
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toBe("https://app.test/settings/classroom?status=error");
  expect(res.headers.get("set-cookie")).toBeNull();
});

test("not configured redirects to unavailable (302) and sets no cookie", async () => {
  state.configured = false;
  const res = await GET();
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toBe("https://app.test/settings/classroom?status=unavailable");
  expect(res.headers.get("set-cookie")).toBeNull();
});

test("redirects to Google (302) and sets the sealed gc_oauth cookie", async () => {
  const before = Date.now();
  const res = await GET();
  expect(res.status).toBe(302);
  const location = new URL(res.headers.get("location")!);
  expect(location.origin).toBe("https://accounts.google.com");
  expect(location.searchParams.get("client_id")).toBe("cid");
  expect(location.searchParams.get("redirect_uri")).toBe("https://app.test/api/google/callback");

  const setCookie = res.headers.get("set-cookie") ?? "";
  expect(setCookie).toMatch(/HttpOnly/i);
  expect(setCookie).toMatch(/Secure/i);
  expect(setCookie).toMatch(/SameSite=lax/i);
  expect(setCookie).toMatch(/Path=\/api\/google\/callback/);
  expect(setCookie).toMatch(/Max-Age=600/);

  const opened = openOAuthState(key, cookieValue(res));
  expect(opened).not.toBeNull();
  expect(opened!.userId).toBe(USER);
  expect(opened!.state).toBe(location.searchParams.get("state"));
  expect(opened!.expiresAt).toBeGreaterThanOrEqual(before + 600_000);
  expect(opened!.expiresAt).toBeLessThanOrEqual(Date.now() + 600_000);
  expect(setCookie).not.toContain(opened!.codeVerifier);
  const { createHash } = await import("node:crypto");
  expect(location.searchParams.get("code_challenge")).toBe(createHash("sha256").update(opened!.codeVerifier).digest("base64url"));
});

test("on plain http the cookie is not Secure", async () => {
  state.appUrl = "http://localhost:3000";
  const res = await GET();
  expect(res.headers.get("set-cookie") ?? "").not.toMatch(/Secure/i);
});
