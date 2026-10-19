import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { isOrgAdmin, requireOrg } from "./lib/auth";
import { rateFromCost } from "./lib/quoteMath";
import {
  approvedRateLookup,
  canApproveRateCard,
  lineKey,
  lookupForQuote,
  rateCardLabel,
} from "./lib/clientRates";
import { assertEditable } from "./quotes";
import { DEFAULT_MARGINS } from "./quotes";

/**
 * Client rate cards.
 *
 * A client's own rates, kept as overrides on the main rate card rather than a
 * copy of it, so there is one card and a short list of exceptions. One per
 * client. Anyone can propose or edit; an org admin approves; only an approved
 * card prices quote lines. See convex/lib/clientRates.ts for the pricing.
 */

async function loadClient(ctx: QueryCtx, orgId: Id<"organisations">, clientId: Id<"clients">) {
  const client = await ctx.db.get(clientId);
  if (!client || client.orgId !== orgId) throw new Error("Client not found");
  return client;
}

async function cardFor(
  ctx: QueryCtx,
  orgId: Id<"organisations">,
  clientId: Id<"clients">
): Promise<Doc<"clientRateCards"> | null> {
  return await ctx.db
    .query("clientRateCards")
    .withIndex("by_org_and_client", (q) => q.eq("orgId", orgId).eq("clientId", clientId))
    .unique();
}

/**
 * The card to edit: the client's one, made as a draft if there is none yet.
 * Any edit leaves it a draft, so an approved card cannot be changed behind the
 * approver's back.
 */
async function draftFor(
  ctx: MutationCtx,
  orgId: Id<"organisations">,
  clientId: Id<"clients">,
  userId: string
): Promise<Id<"clientRateCards">> {
  await loadClient(ctx, orgId, clientId);
  const existing = await cardFor(ctx, orgId, clientId);
  if (!existing) {
    return await ctx.db.insert("clientRateCards", {
      orgId,
      clientId,
      status: "draft",
      updatedBy: userId,
    });
  }
  await ctx.db.patch(existing._id, {
    status: "draft",
    updatedBy: userId,
    approvedBy: undefined,
    approvedAt: undefined,
  });
  return existing._id;
}

/** Whether the caller can approve, so the page can show the button or not. */
export const access = query({
  args: {},
  handler: async (ctx) => {
    const { identity } = await requireOrg(ctx);
    return { canApprove: canApproveRateCard(isOrgAdmin(identity as unknown as Record<string, unknown>)) };
  },
});

/** Every client that has a card, for the overview on the rate card page. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const { org } = await requireOrg(ctx);
    const cards = await ctx.db
      .query("clientRateCards")
      .withIndex("by_org", (q) => q.eq("orgId", org._id))
      .collect();
    const out = [];
    for (const card of cards) {
      const client = await ctx.db.get(card.clientId);
      const items = await ctx.db
        .query("clientRateCardItems")
        .withIndex("by_rate_card", (q) => q.eq("rateCardId", card._id))
        .collect();
      out.push({
        _id: card._id,
        clientId: card.clientId,
        clientName: client?.name ?? "Unknown client",
        status: card.status,
        overrideCount: items.length,
        approvedAt: card.approvedAt ?? null,
      });
    }
    return out.sort((a, b) => a.clientName.localeCompare(b.clientName));
  },
});

/** One client's card with its overrides next to the main rate they replace. */
export const get = query({
  args: { clientId: v.id("clients") },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const client = await loadClient(ctx, org._id, args.clientId);
    const card = await cardFor(ctx, org._id, args.clientId);
    if (!card) return { client: { _id: client._id, name: client.name }, card: null, overrides: [] };

    const rows = await ctx.db
      .query("clientRateCardItems")
      .withIndex("by_rate_card", (q) => q.eq("rateCardId", card._id))
      .collect();
    const overrides = [];
    for (const row of rows) {
      const item = await ctx.db.get(row.itemId);
      if (!item || item.orgId !== org._id) continue;
      overrides.push({
        itemId: item._id,
        section: item.section,
        name: item.name,
        unit: item.unit,
        costPence: item.costPence,
        mainRatePence: rateFromCost(
          item.costPence,
          DEFAULT_MARGINS,
          DEFAULT_MARGINS.roundToPence
        ),
        ratePence: row.ratePence,
      });
    }
    overrides.sort(
      (a, b) => a.section.localeCompare(b.section) || a.name.localeCompare(b.name)
    );
    return {
      client: { _id: client._id, name: client.name },
      card: {
        _id: card._id,
        status: card.status,
        approvedAt: card.approvedAt ?? null,
        updatedBy: card.updatedBy ?? null,
        approvedBy: card.approvedBy ?? null,
      },
      overrides,
    };
  },
});

/** Sets what a client pays for one rate card line. Leaves the card a draft. */
export const setRate = mutation({
  args: { clientId: v.id("clients"), itemId: v.id("rateCardItems"), ratePence: v.number() },
  handler: async (ctx, args) => {
    const { identity, org } = await requireOrg(ctx);
    if (!Number.isFinite(args.ratePence) || args.ratePence < 0) {
      throw new Error("Rate must be zero or more");
    }
    const item = await ctx.db.get(args.itemId);
    if (!item || item.orgId !== org._id) throw new Error("Rate card line not found");

    const cardId = await draftFor(ctx, org._id, args.clientId, identity.subject);
    const existing = await ctx.db
      .query("clientRateCardItems")
      .withIndex("by_rate_card_and_item", (q) =>
        q.eq("rateCardId", cardId).eq("itemId", args.itemId)
      )
      .unique();
    const ratePence = Math.round(args.ratePence);
    if (existing) await ctx.db.patch(existing._id, { ratePence });
    else {
      await ctx.db.insert("clientRateCardItems", {
        orgId: org._id,
        rateCardId: cardId,
        itemId: args.itemId,
        ratePence,
      });
    }
    return null;
  },
});

/** Takes one override off, so the line goes back to the main rate. */
export const clearRate = mutation({
  args: { clientId: v.id("clients"), itemId: v.id("rateCardItems") },
  handler: async (ctx, args) => {
    const { identity, org } = await requireOrg(ctx);
    const card = await cardFor(ctx, org._id, args.clientId);
    if (!card) return null;
    const row = await ctx.db
      .query("clientRateCardItems")
      .withIndex("by_rate_card_and_item", (q) =>
        q.eq("rateCardId", card._id).eq("itemId", args.itemId)
      )
      .unique();
    if (!row) return null;
    await draftFor(ctx, org._id, args.clientId, identity.subject);
    await ctx.db.delete(row._id);
    return null;
  },
});

/** An admin signs the card off, and from then on it prices new quote lines. */
export const approve = mutation({
  args: { clientId: v.id("clients") },
  handler: async (ctx, args) => {
    const { identity, org } = await requireOrg(ctx);
    if (!canApproveRateCard(isOrgAdmin(identity as unknown as Record<string, unknown>))) {
      throw new Error("Only an admin can approve a client rate card");
    }
    const card = await cardFor(ctx, org._id, args.clientId);
    if (!card) throw new Error("This client has no rate card yet");
    const rows = await ctx.db
      .query("clientRateCardItems")
      .withIndex("by_rate_card", (q) => q.eq("rateCardId", card._id))
      .take(1);
    if (rows.length === 0) throw new Error("Add at least one rate before approving");
    await ctx.db.patch(card._id, {
      status: "approved",
      approvedBy: identity.subject,
      approvedAt: Date.now(),
    });
    return null;
  },
});

/** Deletes a client's card. An approved one can only be deleted by an admin. */
export const remove = mutation({
  args: { clientId: v.id("clients") },
  handler: async (ctx, args) => {
    const { identity, org } = await requireOrg(ctx);
    const card = await cardFor(ctx, org._id, args.clientId);
    if (!card) return null;
    if (
      card.status === "approved" &&
      !canApproveRateCard(isOrgAdmin(identity as unknown as Record<string, unknown>))
    ) {
      throw new Error("Only an admin can delete an approved client rate card");
    }
    for (const row of await ctx.db
      .query("clientRateCardItems")
      .withIndex("by_rate_card", (q) => q.eq("rateCardId", card._id))
      .collect()) {
      await ctx.db.delete(row._id);
    }
    await ctx.db.delete(card._id);
    return null;
  },
});

/** Which rate card a quote is priced from, and whether another is on offer. */
export const forQuote = query({
  args: { quoteId: v.id("quotes") },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const quote = await ctx.db.get(args.quoteId);
    if (!quote || quote.orgId !== org._id) return null;
    const available = await approvedRateLookup(ctx, org._id, quote.clientId);
    const applied = quote.clientRateCardId
      ? await ctx.db.get(quote.clientRateCardId)
      : null;
    return {
      appliedLabel: quote.rateCardLabel ?? null,
      // The card is still approved, so new lines on this quote use it.
      appliedLive: applied?.status === "approved",
      appliedId: quote.clientRateCardId ?? null,
      availableId: available?.card._id ?? null,
      availableLabel:
        available && quote.clientName ? rateCardLabel(quote.clientName) : null,
    };
  },
});

/**
 * Prices a quote from its client's approved card.
 *
 * Lines whose rate was typed by hand are left alone. Lines still on the rate a
 * previous card set go back to the main rate if the new card does not mention
 * them.
 */
export const applyToQuote = mutation({
  args: { quoteId: v.id("quotes") },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const quote = await ctx.db.get(args.quoteId);
    if (!quote || quote.orgId !== org._id) throw new Error("Quote not found");
    assertEditable(quote);
    const next = await approvedRateLookup(ctx, org._id, quote.clientId);
    if (!next || !quote.clientName) {
      throw new Error("This client has no approved rate card");
    }
    const previous = await lookupForQuote(ctx, quote);
    const margins = {
      contingencyBp: quote.contingencyBp,
      profitBp: quote.profitBp,
      insuranceBp: quote.insuranceBp,
    };

    const lines = await ctx.db
      .query("quoteLines")
      .withIndex("by_quote", (q) => q.eq("quoteId", quote._id))
      .collect();
    let changed = 0;
    for (const line of lines) {
      const key = lineKey(line.section, line.name);
      const wasCard = previous?.get(key);
      const onCardRate = wasCard !== undefined && wasCard === line.ratePence;
      if (line.rateOverridden && !onCardRate) continue; // typed by hand
      const override = next.lookup.get(key);
      const ratePence =
        override ?? rateFromCost(line.costPence, margins, quote.roundToPence);
      if (ratePence === line.ratePence && !!line.rateOverridden === (override !== undefined)) {
        continue;
      }
      await ctx.db.patch(line._id, {
        ratePence,
        rateOverridden: override !== undefined ? true : undefined,
      });
      changed += 1;
    }
    await ctx.db.patch(quote._id, {
      clientRateCardId: next.card._id,
      rateCardLabel: rateCardLabel(quote.clientName),
    });
    return { changed };
  },
});
