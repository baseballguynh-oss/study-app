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
