import { v } from "convex/values";
import { mutation, query, MutationCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { requireOrg, requireOrgAdmin } from "./lib/auth";
import { normaliseStatus } from "./lib/projectStatus";
import type { FeedDay } from "./lib/icsFeed";

/**
 * A calendar address the whole team can subscribe to in Google Calendar.
 *
 * The address carries a random token and nothing else identifies the
 * account, so the token is the secret: anyone holding the address can read
 * the shoot days, and nobody can guess it. It can be replaced at any time,
 * which stops the old address working at once. The feed shows job names,
 * dates, call times and places only: no crew, client or money.
 */

const TOKEN_PATTERN = /^[a-f0-9]{48}$/;

function newToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function currentFeed(ctx: { db: MutationCtx["db"] }, orgId: Id<"organisations">) {
  return await ctx.db
    .query("calendarFeeds")
    .withIndex("by_org", (q) => q.eq("orgId", orgId))
    .first();
}

/** Whether the feed is on, and its token for signed-in members to copy. */
export const status = query({
  args: {},
  handler: async (ctx): Promise<{ token: string | null }> => {
    const { org } = await requireOrg(ctx);
    const feed = await ctx.db
      .query("calendarFeeds")
      .withIndex("by_org", (q) => q.eq("orgId", org._id))
      .first();
    return { token: feed?.token ?? null };
  },
});

/** Switches the feed on, or replaces its address with a new one. */
export const enable = mutation({
  args: { replace: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<null> => {
    const { org } = await requireOrgAdmin(ctx);
    const feed = await currentFeed(ctx, org._id);
    if (feed && !args.replace) return null;
    if (feed) await ctx.db.patch(feed._id, { token: newToken() });
    else await ctx.db.insert("calendarFeeds", { orgId: org._id, token: newToken() });
    return null;
  },
});

/** Switches the feed off: the address stops working. */
export const disable = mutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const { org } = await requireOrgAdmin(ctx);
    const feed = await currentFeed(ctx, org._id);
    if (feed) await ctx.db.delete(feed._id);
    return null;
  },
});

/**
 * What the subscribed calendar is made from. Public on purpose: Google
 * Calendar cannot sign in, so the token is the only credential. A wrong or
 * withdrawn token gets nothing, and says nothing about why.
 */
export const feed = query({
  args: { token: v.string() },
  handler: async (ctx, args): Promise<{ name: string; days: FeedDay[] } | null> => {
    if (!TOKEN_PATTERN.test(args.token)) return null;
    const row = await ctx.db
      .query("calendarFeeds")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .unique();
    if (!row) return null;
    const org = await ctx.db.get(row.orgId);
    if (!org) return null;

    const projects = await ctx.db
      .query("projects")
      .withIndex("by_org", (q) => q.eq("orgId", org._id))
      .take(2000);
    const live = new Map<Id<"projects">, Doc<"projects">>();
    for (const project of projects) {
      if (project.archived !== true && project.status !== "archived") live.set(project._id, project);
    }

    // Two months back is enough history for a diary and keeps the feed small.
    const since = new Date(Date.now() - 62 * 86_400_000).toISOString().slice(0, 10);
    const shootDays = await ctx.db
      .query("shootDays")
      .withIndex("by_org_and_date", (q) => q.eq("orgId", org._id).gte("date", since))
      .take(4000);

    const places = new Map<Id<"locations">, string>();
    async function placeOf(id: Id<"locations"> | undefined): Promise<string | undefined> {
      if (!id) return undefined;
      const known = places.get(id);
      if (known !== undefined) return known || undefined;
      const location = await ctx.db.get(id);
      const text = location && location.orgId === org!._id ? [location.name, location.address].filter(Boolean).join(", ") : "";
      places.set(id, text);
      return text || undefined;
    }

    const days: FeedDay[] = [];
    for (const day of shootDays) {
      const project = live.get(day.projectId);
      if (!project || day.date < since) continue;
      days.push({
        id: day._id,
        date: day.date,
        callTime: day.callTime,
        wrapTime: day.wrapTime,
        projectName: project.name,
        jobNumber: project.jobNumber,
        dayLabel: day.label,
        confirmed: normaliseStatus(project.status) === "confirmed",
        location: await placeOf(day.locationIds[0] ?? project.locationId),
      });
    }
    days.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    return { name: `${org.name} shoot days`, days };
  },
});
