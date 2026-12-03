export type UserAccess =
  | { kind: "signed_out" }
  | { kind: "not_onboarded"; userId: string }
  | { kind: "ok"; userId: string };

export function accessFrom(
  user: { id: string } | null,
  profile: { onboarded_at: string | null } | null,
): UserAccess {
  if (!user) return { kind: "signed_out" };
  return profile?.onboarded_at ? { kind: "ok", userId: user.id } : { kind: "not_onboarded", userId: user.id };
}

/** 401 for signed-out callers, 403 for signed-in users who have not finished onboarding (13+ gate). */
export function accessDeniedResponse(a: Exclude<UserAccess, { kind: "ok" }>): Response {
  return a.kind === "signed_out"
    ? Response.json({ code: "SIGNED_OUT" }, { status: 401 })
    : Response.json({ code: "ONBOARDING_REQUIRED" }, { status: 403 });
}

/**
 * Decides what an auth.getUser() error means. "No or invalid session" is a normal signed-out state;
 * anything else (network failure, 5xx, unknown) is an outage and must not be reported as signed out.
 */
export function classifyAuthError(error: { name?: string; status?: number } | null): "signed_out" | "throw" | "none" {
  if (!error) return "none";
  if (error.name === "AuthSessionMissingError") return "signed_out";
  if (error.status === 400 || error.status === 401 || error.status === 403) return "signed_out";
  return "throw";
}
