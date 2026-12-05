import { redirect } from "next/navigation";
import type { UserAccess } from "@/lib/auth/access";

type Deps = { getAccess?: () => Promise<UserAccess> };

/**
 * Server-side gate for every page that shows student data. Returns the verified user id,
 * redirects signed-out visitors to /login and not-onboarded users to /onboarding.
 * An auth outage throws (the (app) error page handles it); it is never treated as signed out.
 */
export async function requireStudent(deps: Deps = {}): Promise<string> {
  // Loaded lazily: the real implementation pulls in next/headers, which unit tests do not need.
  const getAccess = deps.getAccess ?? (await import("@/lib/supabase/server")).getUserAccess;
  const access = await getAccess();
  if (access.kind === "signed_out") redirect("/login");
  if (access.kind === "not_onboarded") redirect("/onboarding");
  return access.userId;
}
