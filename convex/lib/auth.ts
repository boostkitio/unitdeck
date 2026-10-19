import { QueryCtx, MutationCtx } from "../_generated/server";

/**
 * Resolves the authenticated user's active organisation.
 * Tenancy rule: every query/mutation derives the org from the Clerk token,
 * never from client-supplied arguments.
 *
 * The Clerk JWT exposes the active organisation id as `org_id` (legacy session
 * claims) or `o.id` (Clerk's newer compressed org claim shape), depending on
 * instance configuration. Both are checked.
 */
export async function requireIdentity(ctx: QueryCtx | MutationCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("Not authenticated");
  return identity;
}

export function clerkOrgIdFromIdentity(identity: Record<string, unknown>): string | null {
  if (typeof identity.org_id === "string" && identity.org_id.length > 0) {
    return identity.org_id;
  }
  const o = identity.o;
  if (o && typeof o === "object" && "id" in o && typeof (o as { id: unknown }).id === "string") {
    return (o as { id: string }).id;
  }
  return null;
}

/**
 * Whether the caller is an admin of the active Clerk organisation.
 *
 * Read from the token, like the organisation id: `org_role` ("org:admin") in
 * the legacy claims, or `o.rol` ("admin") in the compressed shape.
 */
export function isOrgAdmin(identity: Record<string, unknown>): boolean {
  if (identity.org_role === "org:admin") return true;
  const o = identity.o;
  if (o && typeof o === "object" && "rol" in o) {
    const rol = (o as { rol: unknown }).rol;
    return rol === "admin" || rol === "org:admin";
  }
  return false;
}

export async function requireOrg(ctx: QueryCtx | MutationCtx) {
  const identity = await requireIdentity(ctx);
  const clerkOrgId = clerkOrgIdFromIdentity(identity as unknown as Record<string, unknown>);
  if (!clerkOrgId) throw new Error("No active organisation");
  const org = await ctx.db
    .query("organisations")
    .withIndex("by_clerk_org", (q) => q.eq("clerkOrgId", clerkOrgId))
    .unique();
  if (!org) throw new Error("Organisation not provisioned");
  return { identity, org };
}

/**
 * The caller's role in their active organisation, as Clerk puts it in the
 * token: `org_role` ("org:admin") on a custom JWT template, or `o.rol`
 * ("admin") in Clerk's compressed session claim. Null when the token carries
 * neither, which means the role is unknown rather than "member".
 */
export function orgRoleFromIdentity(identity: Record<string, unknown>): string | null {
  if (typeof identity.org_role === "string" && identity.org_role.length > 0) {
    return identity.org_role;
  }
  const o = identity.o;
  if (o && typeof o === "object" && "rol" in o && typeof (o as { rol: unknown }).rol === "string") {
    return (o as { rol: string }).rol;
  }
  return null;
}

/**
 * Whether the caller may change company-wide settings.
 *
 * An organisation admin may. A role that is present and is not admin may not.
 * If the token carries no role at all (the Convex JWT template has not been
 * given an `org_role` claim) the role is unknown, and we allow the change
 * rather than lock every admin out. Adding `org_role: "{{org.role}}"` to the
 * "convex" JWT template in Clerk turns enforcement on with no code change.
 */
export function canEditCompanySettings(identity: Record<string, unknown>): boolean {
  const role = orgRoleFromIdentity(identity);
  if (role === null) return true;
  return role === "org:admin" || role === "admin";
}

/** Like requireOrg, but throws unless the caller may change company settings. */
export async function requireOrgAdmin(ctx: QueryCtx | MutationCtx) {
  const result = await requireOrg(ctx);
  if (!canEditCompanySettings(result.identity as unknown as Record<string, unknown>)) {
    throw new Error("Only an organisation admin can change company settings");
  }
  return result;
}
