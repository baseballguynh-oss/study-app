export type SessionState = { signedIn: boolean; onboarded: boolean };

const PUBLIC_PREFIXES = ["/auth/", "/pay/", "/api/stripe/"];

function isPublic(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/login" ||
    PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

/**
 * Where the proxy should send this request, or null to let it through.
 * API routes outside the public prefixes return null: they answer 401 themselves.
 */
export function redirectFor(pathname: string, s: SessionState): string | null {
  if (pathname === "/login") {
    if (!s.signedIn) return null;
    return s.onboarded ? "/dashboard" : "/onboarding";
  }
  if (isPublic(pathname)) return null;
  if (pathname === "/api" || pathname.startsWith("/api/")) return null;

  if (!s.signedIn) return `/login?next=${encodeURIComponent(pathname)}`;
  if (!s.onboarded) return pathname === "/onboarding" ? null : "/onboarding";
  return pathname === "/onboarding" ? "/dashboard" : null;
}
