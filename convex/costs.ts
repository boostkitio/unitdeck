import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { requireOrg } from "./lib/auth";
import { quoteCategoryValidator } from "./schema";
import { lineCost } from "./lib/quoteMath";
import { pickBudgetQuote, summariseCosts } from "./lib/costTracker";
import { withoutSuperseded } from "./quotes";

/**
 * The cost tracker: what was actually spent on a production, against the
 * budget the quote set.
 *
 * The budget is read from the quote attached to the production, never copied,
 * so changing the quote changes the budget. Costs are recorded here and carry
 * the quote's own categories and sections so the two line up.
 */

async function loadProject(ctx: QueryCtx, orgId: Id<"organisations">, projectId: Id<"projects">) {
  const project = await ctx.db.get(projectId);
  if (!project || project.orgId !== orgId) throw new Error("Production not found");
  return project;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function cleanDate(value: string | null | undefined): string | undefined {
  const text = value?.trim();
  if (!text) return undefined;
  if (!DATE.test(text) || Number.isNaN(Date.parse(text))) throw new Error("Use a date like 2026-10-19");
  return text;
}

function cleanAmount(pence: number): number {
  if (!Number.isFinite(pence)) throw new Error("Enter an amount");
  return Math.round(pence);
}

/** The quote line a cost is against, which decides its category and section. */
async function linkedLine(
  ctx: QueryCtx,
  orgId: Id<"organisations">,
  projectId: Id<"projects">,
  lineId: Id<"quoteLines">
): Promise<Doc<"quoteLines">> {
  const line = await ctx.db.get(lineId);
  if (!line || line.orgId !== orgId) throw new Error("Quote line not found");
  const quote = await ctx.db.get(line.quoteId);
  if (!quote || quote.projectId !== projectId) {
    throw new Error("That line is not on a quote for this production");
  }
  return line;
}

export const forProject = query({
  args: { projectId: v.id("projects"), quoteId: v.optional(v.id("quotes")) },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    await loadProject(ctx, org._id, args.projectId);

    // Earlier versions of a quote are not a budget: only the latest counts.
    const quotes = withoutSuperseded(
      (
        await ctx.db
          .query("quotes")
          .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
          .collect()
      ).filter((q) => q.archived !== true && q.orgId === org._id && q.isTemplate !== true)
    );

    const chosen =
      (args.quoteId ? quotes.find((q) => q._id === args.quoteId) : undefined) ??
      pickBudgetQuote(quotes);

    const lines = chosen
      ? await ctx.db
          .query("quoteLines")
          .withIndex("by_quote", (q) => q.eq("quoteId", chosen._id))
          .collect()
      : [];
    const budgetLines = lines
      .map((line) => ({
        _id: line._id,
        name: line.name,
        category: line.category,
        section: line.section,
        budgetPence: lineCost(line),
        sortOrder: line.sortOrder ?? 0,
      }))
      .filter((line) => line.budgetPence > 0)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const costs = await ctx.db
      .query("projectCosts")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
      .collect();
    const lineName = new Map(lines.map((l) => [l._id, l.name]));
    const rows = costs
      .map((cost) => ({
        _id: cost._id,
        category: cost.category,
        section: cost.section ?? null,
        quoteLineId: cost.quoteLineId ?? null,
        quoteLine: cost.quoteLineId ? (lineName.get(cost.quoteLineId) ?? null) : null,
        supplier: cost.supplier ?? null,
        description: cost.description,
        amountPence: cost.amountPence,
        incurredOn: cost.incurredOn ?? null,
        notes: cost.notes ?? null,
        _creationTime: cost._creationTime,
      }))
      .sort(
        (a, b) =>
          (b.incurredOn ?? "").localeCompare(a.incurredOn ?? "") ||
          b._creationTime - a._creationTime
      );

    return {
      quotes: quotes
        .sort((a, b) => b._creationTime - a._creationTime)
        .map((q) => ({ _id: q._id, number: q.number, status: q.status })),
      quote: chosen ? { _id: chosen._id, number: chosen.number, status: chosen.status } : null,
      budgetLines,
      costs: rows,
      summary: summariseCosts(
        budgetLines,
        costs.map((c) => ({
          category: c.category,
          section: c.section,
          amountPence: c.amountPence,
        }))
      ),
    };
  },
});

const costFields = {
  category: v.optional(quoteCategoryValidator),
  section: v.optional(v.string()),
  quoteLineId: v.optional(v.id("quoteLines")),
  supplier: v.optional(v.string()),
  description: v.string(),
  amountPence: v.number(),
  incurredOn: v.optional(v.string()),
  notes: v.optional(v.string()),
};

async function resolvePlacement(
  ctx: MutationCtx,
  orgId: Id<"organisations">,
  projectId: Id<"projects">,
  args: { category?: Doc<"projectCosts">["category"]; section?: string; quoteLineId?: Id<"quoteLines"> }
) {
  if (args.quoteLineId) {
    const line = await linkedLine(ctx, orgId, projectId, args.quoteLineId);
    return { category: line.category, section: line.section, quoteLineId: line._id };
  }
  if (!args.category) throw new Error("Choose a category");
  return {
    category: args.category,
    section: args.section?.trim() || undefined,
    quoteLineId: undefined,
  };
}

export const add = mutation({
  args: { projectId: v.id("projects"), ...costFields },
  handler: async (ctx, args) => {
    const { identity, org } = await requireOrg(ctx);
    await loadProject(ctx, org._id, args.projectId);
    if (args.description.trim().length === 0) throw new Error("Say what the cost was for");
    const placement = await resolvePlacement(ctx, org._id, args.projectId, args);
    return await ctx.db.insert("projectCosts", {
      orgId: org._id,
      projectId: args.projectId,
      ...placement,
      supplier: args.supplier?.trim() || undefined,
      description: args.description.trim(),
      amountPence: cleanAmount(args.amountPence),
      incurredOn: cleanDate(args.incurredOn),
      notes: args.notes?.trim() || undefined,
      createdBy: identity.subject,
    });
  },
});

export const update = mutation({
  args: { id: v.id("projectCosts"), ...costFields },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const cost = await ctx.db.get(args.id);
    if (!cost || cost.orgId !== org._id) throw new Error("Cost not found");
    if (args.description.trim().length === 0) throw new Error("Say what the cost was for");
    const placement = await resolvePlacement(ctx, org._id, cost.projectId, args);
    await ctx.db.patch(args.id, {
      ...placement,
      supplier: args.supplier?.trim() || undefined,
      description: args.description.trim(),
      amountPence: cleanAmount(args.amountPence),
      incurredOn: cleanDate(args.incurredOn),
      notes: args.notes?.trim() || undefined,
    });
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id("projectCosts") },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const cost = await ctx.db.get(args.id);
    if (!cost || cost.orgId !== org._id) throw new Error("Cost not found");
    await ctx.db.delete(args.id);
    return null;
  },
});
