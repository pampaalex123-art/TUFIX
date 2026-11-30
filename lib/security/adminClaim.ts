/** Admin authority is the Firebase Auth custom claim, never a profile field or email. */
export function hasAdminClaim(token: { admin?: unknown } | null | undefined): boolean {
  return token?.admin === true;
}

export function nextAdminClaims(
  existing: Record<string, unknown> | null | undefined,
  revoke: boolean,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...(existing || {}) };
  if (revoke) delete next.admin;
  else next.admin = true;
  return next;
}
