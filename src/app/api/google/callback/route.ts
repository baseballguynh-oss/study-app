import { NextResponse, type NextRequest } from "next/server";
import { classroomConfig } from "@/lib/classroom/config";
import { handleGoogleCallback, OAUTH_COOKIE, oauthCookieOptions } from "@/lib/classroom/oauth";
import { getClassroomGateway, getClassroomRepo } from "@/lib/classroom/server";
import { env } from "@/lib/env";
import { logRouteError } from "@/lib/log-error";
import { getCurrentUserId } from "@/lib/supabase/server";

const ROUTE = "google/callback";

/** Thin adapter over handleGoogleCallback. Every response clears the single-use state cookie. */
export async function GET(request: NextRequest): Promise<Response> {
  const appUrl = env.APP_URL;
  let redirect: string;
  try {
    const userId = await getCurrentUserId();
    const config = classroomConfig();
    const gateway = getClassroomGateway();
    if (!userId) {
      redirect = `${appUrl}/login?next=/settings/classroom`;
    } else if (!config || !gateway) {
      redirect = `${appUrl}/settings/classroom?status=unavailable`;
    } else {
      ({ redirect } = await handleGoogleCallback(
        {
          gateway,
          getRepo: getClassroomRepo,
          tokenKey: config.tokenKey,
          appUrl,
          log: (code) => console.error("[route-error]", { route: ROUTE, code }),
        },
        { url: new URL(request.url), cookie: request.cookies.get(OAUTH_COOKIE)?.value ?? null, userId, now: new Date() },
      ));
    }
  } catch (err) {
    logRouteError({ route: ROUTE }, err);
    redirect = `${appUrl}/settings/classroom?status=error`;
  }

  const res = NextResponse.redirect(redirect, 302);
  res.cookies.set(OAUTH_COOKIE, "", oauthCookieOptions(appUrl, 0));
  return res;
}
