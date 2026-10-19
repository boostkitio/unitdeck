import { v } from "convex/values";
import { mutation, query, QueryCtx, MutationCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { requireOrg } from "./lib/auth";
import { joinName } from "./lib/personName";

/**
 * The name to put against a change: the one the person set in UnitDeck first
 * (Clerk's is blank unless the instance has Name enabled), then Clerk's.
 */
export async function authorNameFor(
  ctx: QueryCtx | MutationCtx,
  orgId: Id<"organisations">,
  identity: { subject: string; name?: unknown }
): Promise<string> {
  const profile = await ctx.db
    .query("memberProfiles")
    .withIndex("by_org_user", (q) => q.eq("orgId", orgId).eq("userId", identity.subject))
    .unique();
  return (
    joinName(profile) ||
    (typeof identity.name === "string" ? identity.name.trim() : "") ||
    "A team member"
  );
}

async function ownProject(ctx: QueryCtx, projectId: Id<"projects">, orgId: Id<"organisations">) {
  const project = await ctx.db.get(projectId);
  if (!project || project.orgId !== orgId) return null;
  return project;
}

/** The latest-news log for one production, newest first. */
export const list = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args): Promise<Doc<"projectUpdates">[]> => {
    const { org } = await requireOrg(ctx);
    if (!(await ownProject(ctx, args.projectId, org._id))) return [];
    return await ctx.db
      .query("projectUpdates")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .order("desc")
      .take(200);
  },
});

/** Adds a note to the log, stamped with who wrote it and when. */
export const add = mutation({
  args: { projectId: v.id("projects"), body: v.string() },
  handler: async (ctx, args): Promise<Id<"projectUpdates">> => {
    const { identity, org } = await requireOrg(ctx);
    if (!(await ownProject(ctx, args.projectId, org._id))) throw new Error("Project not found");
    const body = args.body.trim();
    if (body.length === 0) throw new Error("Write the update first");
    if (body.length > 2000) throw new Error("Keep an update under 2000 characters");
    return await ctx.db.insert("projectUpdates", {
      orgId: org._id,
      projectId: args.projectId,
      body,
      authorId: identity.subject,
      authorName: await authorNameFor(ctx, org._id, identity),
    });
  },
});

/** Takes a note off the log, for one added by mistake or gone out of date. */
export const remove = mutation({
  args: { id: v.id("projectUpdates") },
  handler: async (ctx, args): Promise<null> => {
    const { org } = await requireOrg(ctx);
    const update = await ctx.db.get(args.id);
    if (!update || update.orgId !== org._id) throw new Error("Update not found");
    await ctx.db.delete(args.id);
    return null;
  },
});
