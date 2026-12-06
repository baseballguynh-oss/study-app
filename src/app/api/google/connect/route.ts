import { NextResponse } from "next/server";
import { classroomConfig } from "@/lib/classroom/config";
import {
  buildAuthUrl,
  googleRedirectUri,
  newOAuthStart,
  OAUTH_COOKIE,
  OAUTH_STATE_TTL_SECONDS,
  oauthCookieOptions,
  sealOAuthState,
} from "@/lib/classroom/oauth";
import { env } from "@/lib/env";
import { getCurrentUserId } from "@/lib/supabase/server";

/** Starts the separate Classroom consent: PKCE + a random state, both kept in a sealed, short-lived cookie. */
export async function GET(): Promise<Response> {
  const appUrl = env.APP_URL;
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.redirect(`${appUrl}/login?next=/settings/classroom`, 302);
  const config = classroomConfig();
  if (!config) return NextResponse.redirect(`${appUrl}/settings/classroom?status=unavailable`, 302);

  const { state, codeVerifier, codeChallenge } = newOAuthStart();
  const sealed = sealOAuthState(config.tokenKey, {
    userId,
    state,
    codeVerifier,
    expiresAt: Date.now() + OAUTH_STATE_TTL_SECONDS * 1000,
  });
  const res = NextResponse.redirect(
    buildAuthUrl({ clientId: config.clientId, redirectUri: googleRedirectUri(appUrl), state, codeChallenge }),
    302,
  );
  res.cookies.set(OAUTH_COOKIE, sealed, oauthCookieOptions(appUrl, OAUTH_STATE_TTL_SECONDS));
  return res;
}
