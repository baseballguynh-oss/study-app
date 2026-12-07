import { createHash, randomBytes } from "node:crypto";
import { sealToken } from "./token-box";
import {
  buildAuthUrl,
  googleRedirectUri,
  newOAuthStart,
  openOAuthState,
  REQUIRED_SCOPES,
  sealOAuthState,
  statesMatch,
} from "./oauth";

const key = randomBytes(32);
const SCOPES = [
  "https://www.googleapis.com/auth/classroom.courses.readonly",
  "https://www.googleapis.com/auth/classroom.coursework.me.readonly",
  "https://www.googleapis.com/auth/classroom.announcements.readonly",
];

describe("REQUIRED_SCOPES", () => {
  test("is exactly the three read-only Classroom scopes", () => {
    expect([...REQUIRED_SCOPES]).toEqual(SCOPES);
  });
});

describe("buildAuthUrl", () => {
  const url = new URL(
    buildAuthUrl({ clientId: "cid", redirectUri: "https://app.test/api/google/callback", state: "st", codeChallenge: "ch" }),
  );

  test("targets Google's consent endpoint", () => {
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.pathname).toBe("/o/oauth2/v2/auth");
  });

  test.each([
    ["client_id", "cid"],
    ["redirect_uri", "https://app.test/api/google/callback"],
    ["response_type", "code"],
    ["scope", SCOPES.join(" ")],
    ["access_type", "offline"],
    ["prompt", "consent"],
    ["include_granted_scopes", "false"],
    ["code_challenge", "ch"],
    ["code_challenge_method", "S256"],
    ["state", "st"],
  ])("has %s exactly once", (name, value) => {
    expect(url.searchParams.getAll(name)).toEqual([value]);
  });

  test("asks for no other scopes (no openid, email or Drive)", () => {
    const scopes = url.searchParams.get("scope")!.split(" ");
    expect(scopes).toHaveLength(3);
    expect(scopes.some((s) => /openid|email|profile|drive/.test(s))).toBe(false);
  });
});

describe("googleRedirectUri", () => {
  test("is APP_URL + /api/google/callback", () => {
    expect(googleRedirectUri("https://app.test")).toBe("https://app.test/api/google/callback");
  });
});

describe("newOAuthStart", () => {
  test("random base64url state (32 bytes) and verifier (64 bytes), S256 challenge", () => {
    const s = newOAuthStart();
    expect(s.state).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Buffer.from(s.state, "base64url")).toHaveLength(32);
    expect(s.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(Buffer.from(s.codeVerifier, "base64url")).toHaveLength(64);
    expect(s.codeChallenge).toBe(createHash("sha256").update(s.codeVerifier).digest("base64url"));
  });

  test("differs every call", () => {
    const a = newOAuthStart();
    const b = newOAuthStart();
    expect(a.state).not.toBe(b.state);
    expect(a.codeVerifier).not.toBe(b.codeVerifier);
  });
});

describe("sealOAuthState / openOAuthState", () => {
  // A distinctive user id: a short one like "u1" turns up in random base64 now and then.
  const payload = { userId: "user-id-sentinel-7f3a", state: "st", codeVerifier: "v".repeat(86), expiresAt: 1_700_000_000_000 };

  test("round-trips", () => {
    expect(openOAuthState(key, sealOAuthState(key, payload))).toEqual(payload);
  });

  test("the cookie does not carry the verifier or user id in clear", () => {
    const sealed = sealOAuthState(key, payload);
    expect(sealed).not.toContain(payload.codeVerifier);
    expect(sealed).not.toContain(payload.userId);
  });

  test("a wrong key, a tampered value or garbage is null", () => {
    const sealed = sealOAuthState(key, payload);
    expect(openOAuthState(randomBytes(32), sealed)).toBeNull();
    expect(openOAuthState(key, sealed.slice(0, -2) + (sealed.endsWith("A") ? "BB" : "AA"))).toBeNull();
    expect(openOAuthState(key, "garbage")).toBeNull();
    expect(openOAuthState(key, "")).toBeNull();
  });

  test("a token sealed for a user (different AAD) does not open as state", () => {
    expect(openOAuthState(key, sealToken(key, "u1", JSON.stringify(payload)))).toBeNull();
  });

  test("a well-sealed value with the wrong shape is null", () => {
    expect(openOAuthState(key, sealToken(key, "oauth-state", JSON.stringify({ userId: "u1" })))).toBeNull();
    expect(openOAuthState(key, sealToken(key, "oauth-state", "not json"))).toBeNull();
    expect(
      openOAuthState(key, sealToken(key, "oauth-state", JSON.stringify({ ...payload, expiresAt: "soon" }))),
    ).toBeNull();
  });
});

describe("statesMatch", () => {
  test("equal strings match; different or different-length strings do not, without throwing", () => {
    expect(statesMatch("abc", "abc")).toBe(true);
    expect(statesMatch("abc", "abd")).toBe(false);
    expect(statesMatch("abc", "abcd")).toBe(false);
    expect(statesMatch("", "abc")).toBe(false);
  });
});
