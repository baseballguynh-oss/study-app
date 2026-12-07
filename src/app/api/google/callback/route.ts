import { NextResponse, type NextRequest } from "next/server";
import { classroomConfig } from "@/lib/classroom/config";
import { handleGoogleCallback, OAUTH_COOKIE, oauthCookieOptions } from "@/lib/classroom/oauth";
import { getClassroomGateway, getClassroomRepo } from "@/lib/classroom/server";
import { env } from "@/lib/env";
import { logRouteError } from "@/lib/log-error";
import { getUserAccess, type UserAccess } from "@/lib/supabase/server";

const ROUTE = "google/callback";

async function resolveRedirect(request: NextRequest, appUrl: string): Promise<string> {
  let access: UserAccess;
  try {
    access = await getUserAccess();
  } catch (err) {
    logRouteError({ route: ROUTE }, err); // auth outage: never treated as signed out
    return `${appUrl}/settings/classroom?status=error`;
  }
  // Same gate as requireStudent(), branched on directly (its redirect throw would be swallowed by the catch below).
  if (access.kind === "signed_out") return `${appUrl}/login?next=/settings/classroom`;
  if (access.kind === "not_onboarded") return `${appUrl}/onboarding`;

  try {
    const config = classroomConfig();
    const gateway = getClassroomGateway();
    if (!config || !gateway) return `${appUrl}/settings/classroom?status=unavailable`;
    const { redirect } = await handleGoogleCallback(
      {
        gateway,
        getRepo: getClassroomRepo,
        tokenKey: config.tokenKey,
        appUrl,
        log: (code) => console.error("[route-error]", { route: ROUTE, code }),
      },
      {
        url: new URL(request.url),
        cookie: request.cookies.get(OAUTH_COOKIE)?.value ?? null,
        userId: access.userId,
        now: new Date(),
      },
    );
    return redirect;
  } catch (err) {
    logRouteError({ route: ROUTE }, err);
    return `${appUrl}/settings/classroom?status=error`;
  }
}

/** Thin adapter over handleGoogleCallback. Every response clears the single-use state cookie. */
export async function GET(request: NextRequest): Promise<Response> {
  const appUrl = env.APP_URL;
  const res = NextResponse.redirect(await resolveRedirect(request, appUrl), 302);
  res.cookies.set(OAUTH_COOKIE, "", oauthCookieOptions(appUrl, 0));
  return res;
}
