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
import { logRouteError } from "@/lib/log-error";
import { getUserAccess, type UserAccess } from "@/lib/supabase/server";

const ROUTE = "google/connect";

/** Starts the separate Classroom consent: PKCE + a random state, both kept in a sealed, short-lived cookie. */
export async function GET(): Promise<Response> {
  const appUrl = env.APP_URL;
  let access: UserAccess;
  try {
    access = await getUserAccess();
  } catch (err) {
    logRouteError({ route: ROUTE }, err); // auth outage: never treated as signed out
    return NextResponse.redirect(`${appUrl}/settings/classroom?status=error`, 302);
  }
  // Same gate as requireStudent(), branched on directly so no redirect throw is involved.
  if (access.kind === "signed_out") return NextResponse.redirect(`${appUrl}/login?next=/settings/classroom`, 302);
  if (access.kind === "not_onboarded") return NextResponse.redirect(`${appUrl}/onboarding`, 302);
  const { userId } = access;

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
