import type { QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { rateFromCost, type Margins } from "./quoteMath";

/**
 * Client rate cards: how a rate is worked out when a client has one.
 *
 * A client card is a handful of price overrides on top of the main rate card.
 * Anything it does not mention is priced the usual way, from the cost and the
 * quote's margins, so the main card stays the single source of truth.
 */

/** Case- and space-insensitive, because a quote line is a copy made by name. */
export function lineKey(section: string | undefined, name: string): string {
  return `${(section ?? "").trim().toLowerCase()}::${name.replace(/\s+/g, " ").trim().toLowerCase()}`;
}

/** key of a line -> the rate the client card sets for it, in pence. */
export type RateLookup = Map<string, number>;

/**
 * The rate for one line: the client's override if there is one, otherwise the
 * cost with the quote's margins on it.
 */
export function resolveRate(
  line: { section?: string; name: string; costPence: number },
  overrides: RateLookup | null,
  margins: Margins,
  roundToPence: number
): { ratePence: number; fromClientCard: boolean } {
  const override = overrides?.get(lineKey(line.section, line.name));
  if (override !== undefined) return { ratePence: override, fromClientCard: true };
  return { ratePence: rateFromCost(line.costPence, margins, roundToPence), fromClientCard: false };
}

/**
 * Who may approve a client rate card.
 *
 * Anyone can propose and edit a draft; approving is for the organisation's
 * admins. Kept as a function so the rule has one home and one test.
 */
export function canApproveRateCard(isAdmin: boolean): boolean {
  return isAdmin;
}

/** The name a client card goes by on a quote. */
export function rateCardLabel(clientName: string): string {
  return `${clientName.trim()} client rates`;
}

/**
 * The overrides of an approved card, keyed by line, or null when there is no
 * such card. A draft never prices a quote.
 */
export async function approvedRateLookup(
  ctx: QueryCtx,
  orgId: Id<"organisations">,
  clientId: Id<"clients"> | undefined
): Promise<{ card: Doc<"clientRateCards">; lookup: RateLookup } | null> {
  if (!clientId) return null;
  const card = await ctx.db
    .query("clientRateCards")
    .withIndex("by_org_and_client", (q) => q.eq("orgId", orgId).eq("clientId", clientId))
    .unique();
  if (!card || card.status !== "approved") return null;
  return { card, lookup: await lookupFor(ctx, card) };
}

/** The overrides of a card, whatever its status, keyed by line. */
export async function lookupFor(ctx: QueryCtx, card: Doc<"clientRateCards">): Promise<RateLookup> {
  const rows = await ctx.db
    .query("clientRateCardItems")
    .withIndex("by_rate_card", (q) => q.eq("rateCardId", card._id))
    .collect();
  const lookup: RateLookup = new Map();
  for (const row of rows) {
    const item = await ctx.db.get(row.itemId);
    if (!item || item.orgId !== card.orgId) continue;
    lookup.set(lineKey(item.section, item.name), row.ratePence);
  }
  return lookup;
}

/**
 * The lookup a quote should price new lines from: its own card, as long as
 * that card is still approved. Null means the main rate card.
 */
export async function lookupForQuote(
  ctx: QueryCtx,
  quote: Doc<"quotes">
): Promise<RateLookup | null> {
  if (!quote.clientRateCardId) return null;
  const card = await ctx.db.get(quote.clientRateCardId);
  if (!card || card.orgId !== quote.orgId || card.status !== "approved") return null;
  return await lookupFor(ctx, card);
}
