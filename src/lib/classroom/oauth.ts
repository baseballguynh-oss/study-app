import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { errorLogFields } from "@/lib/log-error";
import { openToken, sealToken } from "./token-box";
import { GoogleError, type ClassroomGateway, type ClassroomRepo } from "./types";

export const REQUIRED_SCOPES: readonly string[] = Object.freeze([
  "https://www.googleapis.com/auth/classroom.courses.readonly",
  "https://www.googleapis.com/auth/classroom.coursework.me.readonly",
  "https://www.googleapis.com/auth/classroom.announcements.readonly",
]);

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const STATE_AAD = "oauth-state";

export const OAUTH_COOKIE = "gc_oauth";
export const OAUTH_COOKIE_PATH = "/api/google/callback";
export const OAUTH_STATE_TTL_SECONDS = 600;

export type OAuthState = { userId: string; state: string; codeVerifier: string; expiresAt: number };

export function googleRedirectUri(appUrl: string): string {
  return `${appUrl}${OAUTH_COOKIE_PATH}`;
}

/** Cookie options for `gc_oauth`; pass `maxAge: 0` to clear it (same path). */
export function oauthCookieOptions(appUrl: string, maxAge: number) {
  return {
    httpOnly: true,
    secure: appUrl.startsWith("https://"),
    sameSite: "lax" as const,
    path: OAUTH_COOKIE_PATH,
    maxAge,
  };
}

export function buildAuthUrl(p: { clientId: string; redirectUri: string; state: string; codeChallenge: string }): string {
  const url = new URL(AUTH_ENDPOINT);
  url.search = new URLSearchParams({
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    response_type: "code",
    scope: REQUIRED_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    code_challenge: p.codeChallenge,
    code_challenge_method: "S256",
    state: p.state,
  }).toString();
  return url.toString();
}

export function newOAuthStart(): { state: string; codeVerifier: string; codeChallenge: string } {
  const state = randomBytes(32).toString("base64url");
  const codeVerifier = randomBytes(64).toString("base64url"); // 86 chars, within PKCE's 43..128
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  return { state, codeVerifier, codeChallenge };
}

export function sealOAuthState(key: Buffer, s: OAuthState): string {
  const { userId, state, codeVerifier, expiresAt } = s;
  return sealToken(key, STATE_AAD, JSON.stringify({ userId, state, codeVerifier, expiresAt }));
}

/** Null for anything that is not a cookie this app sealed with this key and the expected shape. */
export function openOAuthState(key: Buffer, sealed: string): OAuthState | null {
  let raw: unknown;
  try {
    raw = JSON.parse(openToken(key, STATE_AAD, sealed));
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const { userId, state, codeVerifier, expiresAt } = raw as Record<string, unknown>;
  if (typeof userId !== "string" || typeof state !== "string" || typeof codeVerifier !== "string") return null;
  if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) return null;
  return { userId, state, codeVerifier, expiresAt };
}

/** Constant-time comparison; different lengths are a mismatch, never a throw. */
export function statesMatch(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

export type CallbackDeps = {
  gateway: ClassroomGateway;
  /** Called only once the state, user and code checks have passed (the service role is created late). */
  getRepo: () => ClassroomRepo;
  tokenKey: Buffer;
  appUrl: string;
  /** Receives an error code only (never a message, token or auth code). */
  log: (code: string) => void;
};

export type CallbackStatus = "connected" | "denied" | "missing_scopes" | "error";

const logCode = (err: unknown): string => {
  if (err instanceof GoogleError) return err.code;
  const f = errorLogFields(err);
  return f.code ?? f.name;
};

/**
 * The OAuth callback, minus the HTTP plumbing. Every outcome clears the state cookie: it is single-use.
 * Nothing is saved unless the sealed cookie opens, has not expired, belongs to the signed-in user and its
 * state matches; and the grant carries a refresh token and all three scopes.
 */
export async function handleGoogleCallback(
  deps: CallbackDeps,
  input: { url: URL; cookie: string | null; userId: string | null; now: Date },
): Promise<{ redirect: string; clearCookie: true }> {
  const done = (status: CallbackStatus) => ({
    redirect: `${deps.appUrl}/settings/classroom?status=${status}`,
    clearCookie: true as const,
  });
  if (!input.userId) return { redirect: `${deps.appUrl}/login?next=/settings/classroom`, clearCookie: true };

  // The cookie and state are checked first, so a forged `?error=` can't pick the message the student sees.
  const params = input.url.searchParams;
  const saved = input.cookie ? openOAuthState(deps.tokenKey, input.cookie) : null;
  if (!saved) return done("error");
  if (input.now.getTime() >= saved.expiresAt) return done("error");
  if (!statesMatch(saved.userId, input.userId)) return done("error");
  const state = params.get("state");
  if (!state || !statesMatch(saved.state, state)) return done("error");

  const error = params.get("error");
  if (error !== null) return done(error === "access_denied" ? "denied" : "error");
  const code = params.get("code");
  if (!code) return done("error");

  let grant: { refreshToken: string | null; scopes: string[] };
  try {
    grant = await deps.gateway.exchangeCode(code, saved.codeVerifier);
  } catch (err) {
    deps.log(logCode(err));
    return done("error");
  }

  const granted = new Set(grant.scopes);
  if (!REQUIRED_SCOPES.every((s) => granted.has(s))) {
    if (grant.refreshToken) await deps.gateway.revoke(grant.refreshToken);
    return done("missing_scopes");
  }
  if (!grant.refreshToken) return done("error");

  try {
    await deps.getRepo().saveConnection(input.userId, sealToken(deps.tokenKey, input.userId, grant.refreshToken), grant.scopes);
  } catch (err) {
    deps.log(logCode(err));
    await deps.gateway.revoke(grant.refreshToken);
    return done("error");
  }
  return done("connected");
}
