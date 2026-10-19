import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { requireOrg } from "./lib/auth";
import { joinName } from "./lib/personName";
import { fromLine, quoteEmail, sendEmail } from "./lib/email";
import { senderOf } from "./lib/sender";
import { quoteCategoryValidator, quoteUnitValidator } from "./schema";
import { inCardOrder, SECTION_CATEGORY } from "./lib/rateCardOrder";
import {
  categoryTotals,
  costFromRate,
  quoteTotals,
  rateFromCost,
  type CategoryTotals,
  type Margins,
  type QuoteLine,
} from "./lib/quoteMath";
import { Doc, Id } from "./_generated/dataModel";
import {
  approvedRateLookup,
  lineKey,
  lookupForQuote,
  rateCardLabel,
  resolveRate,
} from "./lib/clientRates";

/**
 * Quotes.
 *
 * A quote belongs to a production, because in this app a job exists as a
 * project from the enquiry onwards — there is nowhere else it would sit, and
 * hanging it off the project is what lets a quote pull in the crew and kit
 * already booked.
 */

export const CATEGORIES = ["pre", "production", "art", "equipment", "travel", "post"] as const;
export type QuoteCategory = (typeof CATEGORIES)[number];

/** What each heading is called on the client's copy. */
export const CATEGORY_LABELS: Record<QuoteCategory, string> = {
  pre: "Pre Production",
  production: "Production",
  art: "Art Department / Location",
  equipment: "Equipment",
  travel: "Travel and Accommodation",
  post: "Post Production",
};

/**
 * The caveats that go on every quote unless somebody has written their own.
 *
 * These are the ones that were ticked "always include" on the spreadsheet.
 * They are a starting point, not a rule: the caveats box on the quote is free
 * text, so a job with different terms says so.
 */
export const DEFAULT_CAVEATS = [
  "- This quote is valid for 30 days.",
  "- 50% of quoted amount to be paid upfront before work commences, the remaining 50% to be paid on delivery of project.",
  "- Once this quote is accepted any amendment to the scope of work will be subject to additional fees.",
  "- Three edit amends are included per deliverable. Further amends will incur an additional cost.",
];

/** House defaults for a new quote: contingency 10%, profit 10%, insurance 0.30%. */
export const DEFAULT_MARGINS = {
  contingencyBp: 1000,
  profitBp: 1000,
  insuranceBp: 30,
  vatBp: 2000,
  roundToPence: 500,
};

function marginsOf(quote: Doc<"quotes">): Margins {
  return {
    contingencyBp: quote.contingencyBp,
    profitBp: quote.profitBp,
    insuranceBp: quote.insuranceBp,
  };
}

function asLine(row: Doc<"quoteLines">): QuoteLine {
  return {
    costPence: row.costPence,
    ratePence: row.ratePence,
    pax: row.pax,
    unitAmount: row.unitAmount,
  };
}

/**
 * Leaves out any quote whose replacement is also in the list, so a quote that
 * has been revised shows once, as its latest version. A superseded version
 * whose replacement is not in the list (archived, say) still shows: it is the
 * newest thing there.
 */
export function withoutSuperseded<T extends { _id: Id<"quotes">; supersededById?: Id<"quotes"> }>(
  quotes: T[]
): T[] {
  const present = new Set(quotes.map((q) => q._id));
  return quotes.filter((q) => !(q.supersededById && present.has(q.supersededById)));
}

/** An earlier version is a record of what was offered, so it is not edited. */
export function assertEditable(quote: Doc<"quotes">) {
  if (quote.supersededById) {
    throw new Error("This is an earlier version and cannot be changed. Open the latest version.");
  }
}

/** Quotes on a production, newest first. */
export const listForProject = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const project = await ctx.db.get(args.projectId);
    if (!project || project.orgId !== org._id) return [];
    const quotes = withoutSuperseded(
      (
        await ctx.db
          .query("quotes")
          .withIndex("by_project", (q) => q.eq("projectId", args.projectId))
          .collect()
      ).filter((q) => q.archived !== true && q.isTemplate !== true)
    );

    const out = [];
    for (const quote of quotes) {
      const lines = await ctx.db
        .query("quoteLines")
        .withIndex("by_quote", (q) => q.eq("quoteId", quote._id))
        .collect();
      const overrides = await ctx.db
        .query("quoteCategoryOverrides")
        .withIndex("by_quote", (q) => q.eq("quoteId", quote._id))
        .collect();
      out.push({
        _id: quote._id,
        _creationTime: quote._creationTime,
        number: quote.number,
        version: quote.version ?? 1,
        status: quote.status,
        quoteType: quote.quoteType ?? null,
        clientName: quote.clientName ?? null,
        lineCount: lines.length,
        totals: totalsFor(quote, lines, overrides),
      });
    }
    return out.sort((a, b) => b._creationTime - a._creationTime);
  },
});

/** Every quote on the account, for the Quotes tab. */
export const list = query({
  args: { archivedOnly: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const all = await ctx.db
      .query("quotes")
      .withIndex("by_org", (q) => q.eq("orgId", org._id))
      .collect();
    const quotes = withoutSuperseded(
      all.filter(
        (q) =>
          q.isTemplate !== true && (args.archivedOnly ? q.archived === true : q.archived !== true)
      )
    );
    // How many versions each family has, archived ones included, so a row can
    // say "version 2 of 3".
    const familySize = new Map<Id<"quotes">, number>();
    for (const q of all) {
      if (q.rootQuoteId) familySize.set(q.rootQuoteId, (familySize.get(q.rootQuoteId) ?? 0) + 1);
    }

    const out = [];
    for (const quote of quotes) {
      const [project, lines, overrides] = await Promise.all([
        quote.projectId ? ctx.db.get(quote.projectId) : null,
        ctx.db
          .query("quoteLines")
          .withIndex("by_quote", (q) => q.eq("quoteId", quote._id))
          .collect(),
        ctx.db
          .query("quoteCategoryOverrides")
          .withIndex("by_quote", (q) => q.eq("quoteId", quote._id))
          .collect(),
      ]);
      out.push({
        _id: quote._id,
        _creationTime: quote._creationTime,
        number: quote.number,
        version: quote.version ?? 1,
        versionCount: quote.rootQuoteId ? (familySize.get(quote.rootQuoteId) ?? 1) : 1,
        status: quote.status,
        quoteType: quote.quoteType ?? null,
        clientName: quote.clientName ?? null,
        title: quote.title ?? null,
        archived: quote.archived === true,
        projectId: quote.projectId ?? null,
        projectName: project?.name ?? null,
        projectJobNumber: project?.jobNumber ?? null,
        totals: totalsFor(quote, lines, overrides),
      });
    }
    return out.sort((a, b) => b._creationTime - a._creationTime);
  },
});

/** Everything needed to render or edit one quote. */
export const get = query({
  args: { id: v.id("quotes") },
  handler: async (ctx, args): Promise<QuoteView | null> => {
    const { org } = await requireOrg(ctx);
    const quote = await ctx.db.get(args.id);
    if (!quote || quote.orgId !== org._id) return null;
    return await readQuote(ctx, args.id);
  },
});

/**
 * Finds a quote by whatever the URL holds — its reference, or the document id
 * links used before quotes were addressed by reference. Keeping both readable
 * means a bookmark or a link already shared still opens.
 */
export const getByRef = query({
  args: { ref: v.string() },
  handler: async (ctx, args): Promise<QuoteView | null> => {
    const { org } = await requireOrg(ctx);
    const ref = args.ref.trim();
    const byNumber = await ctx.db
      .query("quotes")
      .withIndex("by_org_and_number", (q) => q.eq("orgId", org._id).eq("number", ref))
      .first();
    // Not a reference, so try it as a document id. Anything that is not one
    // normalises to null, and "not found" is the right answer.
    const id = byNumber?._id ?? ctx.db.normalizeId("quotes", ref);
    if (!id) return null;
    const quote = byNumber ?? (await ctx.db.get(id));
    if (!quote || quote.orgId !== org._id) return null;
    return await readQuote(ctx, id);
  },
});

/** Rejects a reference already in use, which the URL depends on. */
async function assertQuoteNumberFree(
  ctx: MutationCtx,
  orgId: Id<"organisations">,
  number: string,
  ignore?: Id<"quotes">
) {
  const taken = await ctx.db
    .query("quotes")
    .withIndex("by_org_and_number", (q) => q.eq("orgId", orgId).eq("number", number))
    .take(2);
  if (taken.some((q) => q._id !== ignore)) {
    throw new Error(`Quote number ${number} is already in use`);
  }
}

export type QuoteView = NonNullable<Awaited<ReturnType<typeof readQuote>>>;

/**
 * Everything a quote is, for whoever is allowed to see it.
 *
 * The permission check belongs to the caller: `get` asks for the caller's
 * organisation, the render-token query asks for an unexpired token. What is
 * read is the same either way, so the client's copy on screen and the copy a
 * headless browser turns into a PDF cannot drift apart.
 */
async function readQuote(ctx: QueryCtx, id: Id<"quotes">) {
  const quote = await ctx.db.get(id);
  if (!quote) return null;

  const [project, lines, overrides, company] = await Promise.all([
    quote.projectId ? ctx.db.get(quote.projectId) : null,
    ctx.db
      .query("quoteLines")
      .withIndex("by_quote", (q) => q.eq("quoteId", quote._id))
      .collect(),
    ctx.db
      .query("quoteCategoryOverrides")
      .withIndex("by_quote", (q) => q.eq("quoteId", quote._id))
      .collect(),
    ctx.db.get(quote.orgId),
  ]);

  // The sheet's own order, worked out from the standard card rather than
  // from when a row was created — otherwise a line added to the card later
  // lands at the bottom of the quote instead of in its section.
  const ordered = inCardOrder<Doc<"quoteLines">>(lines);

  // The name on the client copy follows whoever owns the quote, and a quote
  // written before its owner had a name should read as them now that they
  // do — the name is the person, not a stamp on the row. A name typed into
  // the quote by hand still wins, since somebody meant it.
  // Falls back to whoever wrote it, which is what an owner was before there
  // was one to set, and keeps a quote from going out unsigned. The owner
  // itself is reported as it is stored: a quote set to nobody says nobody.
  const namedBy = quote.ownerId ?? quote.createdBy;
  let producerName = quote.producerName;
  if (namedBy) {
    const profile = await ctx.db
      .query("memberProfiles")
      .withIndex("by_org_user", (q) => q.eq("orgId", quote.orgId).eq("userId", namedBy))
      .unique();
    const owned = joinName(profile);
    if (owned) producerName = owned;
  }

  return {
    quote: { ...quote, producerName },
    project: project
      ? { _id: project._id, name: project.name, jobNumber: project.jobNumber ?? null }
      : null,
    lines: ordered,
    overrides: overrides.map((o) => ({ category: o.category, totalPence: o.totalPence })),
    totals: totalsFor(quote, lines, overrides),
    byCategory: CATEGORIES.map((category) => ({
      category,
      label: CATEGORY_LABELS[category],
      totals: categoryTotalsFor(quote, lines, overrides, category),
    })),
    company: {
      name: company?.name ?? "",
      invoicing: company?.settings?.invoicing ?? null,
      termsUrl: company?.settings?.termsUrl ?? null,
      logoUrl: company?.settings?.logoStorageId
        ? ((await ctx.storage.getUrl(company.settings.logoStorageId)) ?? null)
        : null,
    },
  };
}

function categoryTotalsFor(
  quote: Doc<"quotes">,
  lines: Doc<"quoteLines">[],
  overrides: Doc<"quoteCategoryOverrides">[],
  category: QuoteCategory
): CategoryTotals {
  const override = overrides.find((o) => o.category === category);
  return categoryTotals(
    lines.filter((l) => l.category === category).map(asLine),
    marginsOf(quote),
    { roundToPence: quote.roundToPence, overrideTotal: override?.totalPence }
  );
}

function totalsFor(
  quote: Doc<"quotes">,
  lines: Doc<"quoteLines">[],
  overrides: Doc<"quoteCategoryOverrides">[]
) {
  return quoteTotals(
    CATEGORIES.map((c) => categoryTotalsFor(quote, lines, overrides, c)),
    { discountPence: quote.discountPence ?? 0, vatBp: quote.vatBp }
  );
}

/**
 * Starts a quote.
 *
 * A production is optional, because a quote is often what wins the work: the
 * job does not exist yet, and making somebody invent a project to price
 * against would put a fake production in the list every time a client asked
 * "roughly what would this cost". Attach it to a production later, from the
 * production.
 *
 * Where a production is given, the client and the caveats marked "always
 * include" come across with it, because retyping them is the part of quoting
 * that wastes the most time.
 */
export const create = mutation({
  args: {
    projectId: v.optional(v.id("projects")),
    clientId: v.optional(v.id("clients")),
    title: v.optional(v.string()),
    number: v.optional(v.string()),
    quoteType: v.optional(v.string()),
    /** Start from a template's lines and margins instead of the blank rate card. */
    templateId: v.optional(v.id("quotes")),
  },
  handler: async (ctx, args) => {
    const { identity, org } = await requireOrg(ctx);

    const template = args.templateId ? await ctx.db.get(args.templateId) : null;
    if (args.templateId && (!template || template.orgId !== org._id || !template.isTemplate)) {
      throw new Error("Template not found");
    }

    const project = args.projectId ? await ctx.db.get(args.projectId) : null;
    if (args.projectId && (!project || project.orgId !== org._id)) {
      throw new Error("Project not found");
    }

    // Named on the quote if given, otherwise whoever the production is for.
    const clientId = args.clientId ?? project?.clientId;
    const client = clientId ? await ctx.db.get(clientId) : null;
    if (clientId && (!client || client.orgId !== org._id)) {
      throw new Error("Client not found");
    }

    const houseCaveats = await ctx.db
      .query("caveats")
      .withIndex("by_org", (q) => q.eq("orgId", org._id))
      .collect();
    const chosen = houseCaveats
      .filter((c) => c.alwaysInclude && !c.archived)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((c) => c.text);

    const title = args.title?.trim() || undefined;
    const number =
      args.number?.trim() ||
      (await nextNumber(ctx, org._id, client?.name ?? project?.name ?? title ?? null));
    if (args.number?.trim()) await assertQuoteNumberFree(ctx, org._id, number);

    // The name they set in UnitDeck first: Clerk's is blank unless the
    // instance has Name enabled, which is why memberProfiles exists.
    const profile = await ctx.db
      .query("memberProfiles")
      .withIndex("by_org_user", (q) =>
        q.eq("orgId", org._id).eq("userId", identity.subject)
      )
      .unique();
    const ownName =
      joinName(profile) ||
      (typeof identity.name === "string" ? identity.name.trim() : "") ||
      undefined;

    // A client with an approved rate card is quoted from it.
    const clientRates = await approvedRateLookup(ctx, org._id, clientId);

    const quoteId = await ctx.db.insert("quotes", {
      orgId: org._id,
      projectId: args.projectId,
      clientRateCardId: clientRates?.card._id,
      rateCardLabel: clientRates && client ? rateCardLabel(client.name) : undefined,
      title,
      number,
      status: "draft",
      createdBy: identity.subject,
      ownerId: identity.subject,
      quoteType: args.quoteType ?? "Ballpark",
      clientId,
      clientName: client?.name,
      producerName: ownName,
      producerEmail: typeof identity.email === "string" ? identity.email : undefined,
      // The house list where there is one, otherwise the standing terms —
      // never an empty box, since the terms are the same on almost every job
      // and a quote that goes out without them is a quote with no terms.
      caveats: chosen.length > 0 ? chosen : DEFAULT_CAVEATS,
      ...DEFAULT_MARGINS,
      discountPence: 0,
    });

    // From a template, the lines come across as the template has them, with
    // the margins and terms it was written on. The client, production and
    // caveats stay this quote's own.
    if (template) {
      await ctx.db.patch(quoteId, {
        contingencyBp: template.contingencyBp,
        profitBp: template.profitBp,
        insuranceBp: template.insuranceBp,
        vatBp: template.vatBp,
        roundToPence: template.roundToPence,
        discountPence: template.discountPence,
        deliverables: template.deliverables,
      });
      await copyLines(ctx, template._id, quoteId);

      // A template saved from one client's quote carries that client's card
      // rates. Put those lines back on this quote's own rates (this client's
      // card, or cost plus margins); a rate typed by hand stays as it is.
      const templateRates = await lookupForQuote(ctx, template);
      if (templateRates || clientRates) {
        const copied = await ctx.db
          .query("quoteLines")
          .withIndex("by_quote", (q) => q.eq("quoteId", quoteId))
          .collect();
        for (const line of copied) {
          const cardRate = templateRates?.get(lineKey(line.section, line.name));
          const fromTemplateCard = cardRate !== undefined && cardRate === line.ratePence;
          if (line.rateOverridden && !fromTemplateCard) continue;
          const priced = resolveRate(
            line,
            clientRates?.lookup ?? null,
            marginsOf(template),
            template.roundToPence
          );
          if (priced.ratePence === line.ratePence && !!line.rateOverridden === priced.fromClientCard) {
            continue;
          }
          await ctx.db.patch(line._id, {
            ratePence: priced.ratePence,
            rateOverridden: priced.fromClientCard ? true : undefined,
          });
        }
      }
      return quoteId;
    }

    // Every line on the rate card comes onto the quote, priced but with
    // nothing against it. Pricing then means filling in how many and how long,
    // exactly as the spreadsheet worked — and a chargeable line you have
    // forgotten is a line you can see, rather than one you never thought to
    // look for. A line with nothing against it totals zero and is not printed.
    const card = await ctx.db
      .query("rateCardItems")
      .withIndex("by_org", (q) => q.eq("orgId", org._id))
      .collect();
    const margins = {
      contingencyBp: DEFAULT_MARGINS.contingencyBp,
      profitBp: DEFAULT_MARGINS.profitBp,
      insuranceBp: DEFAULT_MARGINS.insuranceBp,
    };

    let sortOrder = 0;
    for (const item of card
      .filter((i) => !i.archived)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))) {
      sortOrder += 1;
      const priced = resolveRate(
        item,
        clientRates?.lookup ?? null,
        margins,
        DEFAULT_MARGINS.roundToPence
      );
      await ctx.db.insert("quoteLines", {
        orgId: org._id,
        quoteId,
        category: item.category,
        section: item.section,
        name: item.name,
        notes: item.notes,
        unit: item.unit,
        pax: 0,
        unitAmount: 0,
        costPence: item.costPence,
        ratePence: priced.ratePence,
        rateOverridden: priced.fromClientCard ? true : undefined,
        sortOrder,
      });
    }

    return quoteId;
  },
});

/**
 * The house reference: the date backwards, who it is for, and which go this is.
 *
 * 260827_Ala_1 — 27 August 2026, for Alan, first version. Sorting by name puts
 * quotes in date order, which is the point of writing the date that way round.
 *
 * The version is the next one free for that day and that name, so a second
 * quote written for the same client on the same day is _2 rather than a
 * collision.
 */
export function quoteNumber(date: Date, named: string | null, version: number): string {
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const letters = (named ?? "").replace(/[^A-Za-z]/g, "").slice(0, 3);
  const stem = letters
    ? letters[0].toUpperCase() + letters.slice(1).toLowerCase()
    : "Job";
  return `${yy}${mm}${dd}_${stem}_${version}`;
}

/** Splits a reference back into the part that identifies it and its version. */
export function parseQuoteNumber(
  number: string
): { stem: string; version: number } | null {
  const match = /^(\d{6}_[A-Za-z]{1,3})_(\d+)$/.exec(number);
  if (!match) return null;
  return { stem: match[1], version: Number(match[2]) };
}

async function nextNumber(
  ctx: MutationCtx,
  orgId: Id<"organisations">,
  named: string | null
): Promise<string> {
  const now = new Date();
  const existing = await ctx.db
    .query("quotes")
    .withIndex("by_org", (q) => q.eq("orgId", orgId))
    .collect();

  let version = 1;
  while (existing.some((q) => q.number === quoteNumber(now, named, version))) {
    version += 1;
  }
  return quoteNumber(now, named, version);
}

/** Quotes not yet on any production, for picking one from a production. */
export const listUnattached = query({
  args: {},
  handler: async (ctx) => {
    const { org } = await requireOrg(ctx);
    const quotes = await ctx.db
      .query("quotes")
      .withIndex("by_org", (q) => q.eq("orgId", org._id))
      .collect();

    const out = [];
    for (const quote of withoutSuperseded(
      quotes.filter(
        (q) => q.projectId === undefined && q.archived !== true && q.isTemplate !== true
      )
    )) {
      const [lines, overrides] = await Promise.all([
        ctx.db
          .query("quoteLines")
          .withIndex("by_quote", (q) => q.eq("quoteId", quote._id))
          .collect(),
        ctx.db
          .query("quoteCategoryOverrides")
          .withIndex("by_quote", (q) => q.eq("quoteId", quote._id))
          .collect(),
      ]);
      out.push({
        _id: quote._id,
        _creationTime: quote._creationTime,
        number: quote.number,
        title: quote.title ?? null,
        status: quote.status,
        clientName: quote.clientName ?? null,
        totals: totalsFor(quote, lines, overrides),
      });
    }
    return out.sort((a, b) => b._creationTime - a._creationTime);
  },
});

/**
 * Puts a quote on a production, or takes it off again with `projectId: null`.
 *
 * A quote that has no client of its own takes the production's, since that is
 * plainly who it is for. One that already names a client keeps it: the quote
 * is the document, and it should not change under whoever it was sent to.
 */
export const setProject = mutation({
  args: {
    id: v.id("quotes"),
    projectId: v.union(v.id("projects"), v.null()),
  },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const quote = await ctx.db.get(args.id);
    if (!quote || quote.orgId !== org._id) throw new Error("Quote not found");

    if (args.projectId === null) {
      await setQuoteProject(ctx, quote, undefined);
      return null;
    }

    const project = await ctx.db.get(args.projectId);
    if (!project || project.orgId !== org._id) throw new Error("Project not found");
    if (quote.isTemplate) throw new Error("A template cannot go on a production. Start a quote from it.");

    const patch: Record<string, unknown> = { projectId: args.projectId };
    if (quote.clientId === undefined && project.clientId !== undefined) {
      const client = await ctx.db.get(project.clientId);
      if (client && client.orgId === org._id) {
        patch.clientId = client._id;
        patch.clientName = client.name;
      }
    }
    await setQuoteProject(ctx, quote, args.projectId, patch);
    return null;
  },
});

/**
 * Files a quote on a production, or takes it off. Earlier versions go with it,
 * so a revised quote is never split across two places.
 */
export async function setQuoteProject(
  ctx: MutationCtx,
  quote: Doc<"quotes">,
  projectId: Id<"projects"> | undefined,
  extra: Record<string, unknown> = {}
) {
  await ctx.db.patch(quote._id, { ...extra, projectId });
  if (!quote.rootQuoteId) return;
  for (const sibling of await ctx.db
    .query("quotes")
    .withIndex("by_rootQuoteId", (q) => q.eq("rootQuoteId", quote.rootQuoteId))
    .collect()) {
    if (sibling._id !== quote._id && sibling.orgId === quote.orgId) {
      await ctx.db.patch(sibling._id, { projectId });
    }
  }
}

export const update = mutation({
  args: {
    id: v.id("quotes"),
    number: v.optional(v.string()),
    title: v.optional(v.union(v.string(), v.null())),
    status: v.optional(
      v.union(v.literal("draft"), v.literal("sent"), v.literal("accepted"), v.literal("declined"))
    ),
    quoteType: v.optional(v.string()),
    clientId: v.optional(v.union(v.id("clients"), v.null())),
    clientContact: v.optional(v.union(v.string(), v.null())),
    ownerId: v.optional(v.union(v.string(), v.null())),
    producerName: v.optional(v.union(v.string(), v.null())),
    producerEmail: v.optional(v.union(v.string(), v.null())),
    producerPhone: v.optional(v.union(v.string(), v.null())),
    deliverables: v.optional(v.union(v.string(), v.null())),
    caveats: v.optional(v.array(v.string())),
    clientNotes: v.optional(v.union(v.string(), v.null())),
    internalNotes: v.optional(v.union(v.string(), v.null())),
    contingencyBp: v.optional(v.number()),
    profitBp: v.optional(v.number()),
    insuranceBp: v.optional(v.number()),
    vatBp: v.optional(v.number()),
    roundToPence: v.optional(v.number()),
    discountPence: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const quote = await ctx.db.get(args.id);
    if (!quote || quote.orgId !== org._id) throw new Error("Quote not found");
    // Marking an earlier version declined, say, is still allowed; its content
    // is not.
    const edits = Object.entries(args).filter(([key]) => key !== "id" && key !== "status");
    if (edits.some(([, value]) => value !== undefined)) assertEditable(quote);

    const patch: Record<string, unknown> = {};
    if (args.number !== undefined) {
      if (args.number.trim().length === 0) throw new Error("A quote needs a number");
      await assertQuoteNumberFree(ctx, org._id, args.number.trim(), args.id);
      patch.number = args.number.trim();
    }
    if (args.status !== undefined) {
      patch.status = args.status;
      if (args.status === "sent" && quote.issuedAt === undefined) patch.issuedAt = Date.now();
      if (args.status === "accepted") patch.acceptedAt = Date.now();
      if (args.status === "declined") patch.declinedAt = Date.now();
    }
    if (args.quoteType !== undefined) patch.quoteType = args.quoteType;
    if (args.clientId !== undefined) {
      patch.clientId = args.clientId ?? undefined;
      if (args.clientId) {
        const client = await ctx.db.get(args.clientId);
        if (!client || client.orgId !== org._id) throw new Error("Client not found");
        patch.clientName = client.name;
      } else {
        patch.clientName = undefined;
      }
    }
    for (const key of ["title", "clientContact", "producerName", "producerEmail", "producerPhone", "deliverables"] as const) {
      const value = args[key];
      if (value !== undefined) patch[key] = value?.trim() || undefined;
    }
    if (args.ownerId !== undefined) {
      patch.ownerId = args.ownerId ?? undefined;
      // Handing a quote over hands over the name on it, so a name stamped in
      // for the old owner is cleared and read from the new one instead.
      patch.producerName = undefined;
      patch.producerEmail = undefined;
    }
    if (args.caveats !== undefined) patch.caveats = args.caveats;
    for (const key of ["clientNotes", "internalNotes"] as const) {
      const value = args[key];
      if (value !== undefined) patch[key] = value?.trim() || undefined;
    }
    for (const key of ["contingencyBp", "profitBp", "insuranceBp", "vatBp", "roundToPence", "discountPence"] as const) {
      const value = args[key];
      if (value === undefined) continue;
      if (!Number.isFinite(value) || value < 0) throw new Error("That has to be zero or more");
      patch[key] = Math.round(value);
    }

    await ctx.db.patch(args.id, patch);
    return null;
  },
});

/**
 * Puts a quote away, or brings it back.
 *
 * Not deleted: a quote that lost the job is still the record of what was
 * offered, and the same thing quoted again next year starts from it.
 */
export const setArchived = mutation({
  args: { id: v.id("quotes"), archived: v.boolean() },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const quote = await ctx.db.get(args.id);
    if (!quote || quote.orgId !== org._id) throw new Error("Quote not found");
    await ctx.db.patch(args.id, { archived: args.archived || undefined });
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id("quotes") },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const quote = await ctx.db.get(args.id);
    if (!quote || quote.orgId !== org._id) throw new Error("Quote not found");
    // The list only offers this beside an archived quote. The same rule here,
    // so a live quote cannot be removed by calling the mutation directly.
    // A template is not a record of anything offered, so it can go directly.
    if (quote.archived !== true && quote.isTemplate !== true) {
      throw new Error("Archive the quote before deleting it");
    }
    // Deleting the latest version puts the one before it back in charge.
    if (quote.rootQuoteId) {
      for (const sibling of await ctx.db
        .query("quotes")
        .withIndex("by_rootQuoteId", (q) => q.eq("rootQuoteId", quote.rootQuoteId))
        .collect()) {
        if (sibling.supersededById === args.id) {
          await ctx.db.patch(sibling._id, { supersededById: undefined });
        }
      }
    }
    for (const line of await ctx.db.query("quoteLines").withIndex("by_quote", (q) => q.eq("quoteId", args.id)).collect()) {
      await ctx.db.delete(line._id);
    }
    for (const o of await ctx.db.query("quoteCategoryOverrides").withIndex("by_quote", (q) => q.eq("quoteId", args.id)).collect()) {
      await ctx.db.delete(o._id);
    }
    await ctx.db.delete(args.id);
    return null;
  },
});

// ---------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------

async function loadQuote(
  ctx: MutationCtx,
  quoteId: Id<"quotes">,
  options: { allowSuperseded?: boolean } = {}
) {
  const { org } = await requireOrg(ctx);
  const quote = await ctx.db.get(quoteId);
  if (!quote || quote.orgId !== org._id) throw new Error("Quote not found");
  if (!options.allowSuperseded) assertEditable(quote);
  return { org, quote };
}

/** Onto the end of the quote, so a line lands where it was added. */
async function nextSortOrder(ctx: MutationCtx, quoteId: Id<"quotes">) {
  const lines = await ctx.db
    .query("quoteLines")
    .withIndex("by_quote", (q) => q.eq("quoteId", quoteId))
    .collect();
  return lines.reduce((max, l) => Math.max(max, l.sortOrder ?? 0), 0) + 1;
}

/**
 * Adds a line.
 *
 * The rate is worked out from the cost and the quote's margins unless one is
 * given, and either way it is written down. From here on the line carries its
 * own rate: the rate card can change without touching a quote that has gone
 * out, which is the whole reason the figures are snapshotted.
 */
export const addLine = mutation({
  args: {
    quoteId: v.id("quotes"),
    category: quoteCategoryValidator,
    section: v.optional(v.string()),
    name: v.string(),
    notes: v.optional(v.string()),
    clientNotes: v.optional(v.string()),
    unit: quoteUnitValidator,
    pax: v.optional(v.number()),
    unitAmount: v.optional(v.number()),
    costPence: v.number(),
    /** Given for a pass-through, where the client pays what it costs. */
    ratePence: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { org, quote } = await loadQuote(ctx, args.quoteId);
    if (args.name.trim().length === 0) throw new Error("Name the line");
    if (!Number.isFinite(args.costPence) || args.costPence < 0) {
      throw new Error("Cost must be zero or more");
    }
    const pax = args.pax ?? 1;
    const unitAmount = args.unitAmount ?? 1;
    if (pax < 0 || unitAmount < 0) throw new Error("That has to be zero or more");

    const ratePence =
      args.ratePence ?? rateFromCost(args.costPence, marginsOf(quote), quote.roundToPence);

    return await ctx.db.insert("quoteLines", {
      orgId: org._id,
      quoteId: args.quoteId,
      category: args.category,
      section: args.section?.trim() || undefined,
      name: args.name.trim(),
      notes: args.notes?.trim() || undefined,
      clientNotes: args.clientNotes?.trim() || undefined,
      unit: args.unit,
      pax,
      unitAmount,
      costPence: Math.round(args.costPence),
      ratePence: Math.round(ratePence),
      rateOverridden: args.ratePence !== undefined ? true : undefined,
      sortOrder: await nextSortOrder(ctx, args.quoteId),
    });
  },
});

/** Adds several rate card lines at once, which is how a quote gets built. */
export const addFromRateCard = mutation({
  args: {
    quoteId: v.id("quotes"),
    itemIds: v.array(v.id("rateCardItems")),
    pax: v.optional(v.number()),
    unitAmount: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { org, quote } = await loadQuote(ctx, args.quoteId);
    let sortOrder = await nextSortOrder(ctx, args.quoteId);
    let added = 0;
    const clientRates = await lookupForQuote(ctx, quote);

    for (const itemId of args.itemIds) {
      const item = await ctx.db.get(itemId);
      if (!item || item.orgId !== org._id) continue;
      const priced = resolveRate(item, clientRates, marginsOf(quote), quote.roundToPence);
      await ctx.db.insert("quoteLines", {
        orgId: org._id,
        quoteId: args.quoteId,
        category: item.category,
        section: item.section,
        name: item.name,
        notes: item.notes,
        unit: item.unit,
        pax: args.pax ?? 1,
        unitAmount: args.unitAmount ?? 1,
        costPence: item.costPence,
        ratePence: priced.ratePence,
        rateOverridden: priced.fromClientCard ? true : undefined,
        sortOrder: sortOrder++,
      });
      added++;
    }
    return { added };
  },
});

export const updateLine = mutation({
  args: {
    id: v.id("quoteLines"),
    category: v.optional(quoteCategoryValidator),
    section: v.optional(v.union(v.string(), v.null())),
    name: v.optional(v.string()),
    notes: v.optional(v.union(v.string(), v.null())),
    clientNotes: v.optional(v.union(v.string(), v.null())),
    unit: v.optional(quoteUnitValidator),
    pax: v.optional(v.number()),
    unitAmount: v.optional(v.number()),
    costPence: v.optional(v.number()),
    /** Null puts the line back on the rate the margins give. */
    ratePence: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const line = await ctx.db.get(args.id);
    if (!line || line.orgId !== org._id) throw new Error("Line not found");
    const quote = await ctx.db.get(line.quoteId);
    if (!quote) throw new Error("Quote not found");
    assertEditable(quote);

    const patch: Record<string, unknown> = {};
    if (args.category !== undefined) {
      patch.category = args.category;
      // Moving a line to another category moves it out of its section too: a
      // camera under Post Production would otherwise print under a Cameras
      // heading in the wrong half of the quote. It lands at the end of the
      // category it was moved to, which is where somebody who just moved it
      // looks for it. Naming a section in the same breath wins.
      const belongs = SECTION_CATEGORY.get((line.section ?? "").trim().toLowerCase());
      if (args.section === undefined && belongs !== args.category) patch.section = undefined;
    }
    if (args.section !== undefined) patch.section = args.section?.trim() || undefined;
    if (args.name !== undefined) {
      if (args.name.trim().length === 0) throw new Error("Name the line");
      patch.name = args.name.trim();
    }
    if (args.notes !== undefined) patch.notes = args.notes?.trim() || undefined;
    if (args.clientNotes !== undefined) patch.clientNotes = args.clientNotes?.trim() || undefined;
    if (args.unit !== undefined) patch.unit = args.unit;
    for (const key of ["pax", "unitAmount"] as const) {
      const value = args[key];
      if (value === undefined) continue;
      if (!Number.isFinite(value) || value < 0) throw new Error("That has to be zero or more");
      patch[key] = value;
    }

    const cost = args.costPence ?? line.costPence;
    if (args.costPence !== undefined) {
      if (!Number.isFinite(args.costPence) || args.costPence < 0) {
        throw new Error("Cost must be zero or more");
      }
      patch.costPence = Math.round(args.costPence);
    }

    if (args.ratePence === null) {
      // Back onto the derived rate, at the quote's current margins.
      patch.ratePence = rateFromCost(cost, marginsOf(quote), quote.roundToPence);
      patch.rateOverridden = undefined;
    } else if (args.ratePence !== undefined) {
      if (!Number.isFinite(args.ratePence) || args.ratePence < 0) {
        throw new Error("Rate must be zero or more");
      }
      patch.ratePence = Math.round(args.ratePence);
      patch.rateOverridden = true;
      // The cost follows the rate backwards, unless the cost was set in the
      // same breath — then the producer has said what both are and neither
      // should be worked out from the other. Typing a rate is how a producer
      // works: they know what the job will bear, and the cost that leaves is
      // the answer. Letting the two drift apart makes the margin the quote
      // claims to be carrying a fiction.
      if (args.costPence === undefined) {
        patch.costPence = costFromRate(Math.round(args.ratePence), marginsOf(quote));
      }
    } else if (args.costPence !== undefined && !line.rateOverridden) {
      // The cost moved and nobody had pinned the rate, so it follows.
      patch.ratePence = rateFromCost(cost, marginsOf(quote), quote.roundToPence);
    }

    await ctx.db.patch(args.id, patch);
    return null;
  },
});

export const removeLine = mutation({
  args: { id: v.id("quoteLines") },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const line = await ctx.db.get(args.id);
    if (!line || line.orgId !== org._id) throw new Error("Line not found");
    const quote = await ctx.db.get(line.quoteId);
    if (quote) assertEditable(quote);
    await ctx.db.delete(args.id);
    return null;
  },
});

/**
 * Re-prices every line on the quote at its current margins.
 *
 * Every line, including one whose rate was typed by hand. Moving the profit
 * margin is a statement about the whole quote, and a handful of lines quietly
 * exempt from it is how a quote ends up carrying a margin nobody can account
 * for. A hand-typed rate set its own cost on the way in, so re-pricing works
 * from that cost and the line lands where the new margins put it.
 */
export const repriceLines = mutation({
  args: { quoteId: v.id("quotes") },
  handler: async (ctx, args) => {
    const { quote } = await loadQuote(ctx, args.quoteId);
    const lines = await ctx.db
      .query("quoteLines")
      .withIndex("by_quote", (q) => q.eq("quoteId", args.quoteId))
      .collect();

    // A line the client's rate card sets stays at that rate; the margins only
    // move the lines the card says nothing about.
    const clientRates = await lookupForQuote(ctx, quote);
    let repriced = 0;
    for (const line of lines) {
      const priced = resolveRate(line, clientRates, marginsOf(quote), quote.roundToPence);
      if (priced.ratePence === line.ratePence) continue;
      await ctx.db.patch(line._id, {
        ratePence: priced.ratePence,
        rateOverridden: priced.fromClientCard ? true : undefined,
      });
      repriced++;
    }
    return { repriced };
  },
});

/**
 * The next version of a quote: a copy, numbered _2, _3 and so on.
 *
 * A quote that has gone out is a document somebody has read. Revising it in
 * place would change what they were sent, so a revision is a new quote beside
 * it. The earlier one is kept exactly as it was issued, read-only, and the
 * versions are linked so each can be opened from the others.
 */
export const newVersion = mutation({
  args: { id: v.id("quotes") },
  handler: async (ctx, args) => {
    const { org, quote } = await loadQuote(ctx, args.id);
    if (quote.isTemplate) throw new Error("A template has no versions. Edit it, or start a quote from it.");

    const existing = await ctx.db
      .query("quotes")
      .withIndex("by_org", (q) => q.eq("orgId", org._id))
      .collect();
    const parsed = parseQuoteNumber(quote.number);
    let number: string;
    if (parsed) {
      let version = parsed.version + 1;
      while (existing.some((q) => q.number === `${parsed.stem}_${version}`)) version += 1;
      number = `${parsed.stem}_${version}`;
    } else {
      number = await nextNumber(ctx, org._id, quote.title ?? quote.clientName ?? null);
    }

    const rootQuoteId = quote.rootQuoteId ?? quote._id;
    const family = quote.rootQuoteId
      ? await ctx.db
          .query("quotes")
          .withIndex("by_rootQuoteId", (q) => q.eq("rootQuoteId", rootQuoteId))
          .collect()
      : [quote];
    const version = family.reduce((max, q) => Math.max(max, q.version ?? 1), 1) + 1;

    const copyId = await copyQuote(ctx, quote, { number, rootQuoteId, version });
    await ctx.db.patch(quote._id, {
      rootQuoteId,
      version: quote.version ?? 1,
      supersededById: copyId,
    });
    await moveCostsToNewVersion(ctx, quote, copyId);
    return copyId;
  },
});

/** The versions of a quote, oldest first, for moving between them. */
export const versions = query({
  args: { id: v.id("quotes") },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const quote = await ctx.db.get(args.id);
    if (!quote || quote.orgId !== org._id || !quote.rootQuoteId) return [];
    const family = await ctx.db
      .query("quotes")
      .withIndex("by_rootQuoteId", (q) => q.eq("rootQuoteId", quote.rootQuoteId))
      .collect();

    const out = [];
    for (const member of family.filter((q) => q.orgId === org._id)) {
      const [lines, overrides] = await Promise.all([
        ctx.db
          .query("quoteLines")
          .withIndex("by_quote", (q) => q.eq("quoteId", member._id))
          .collect(),
        ctx.db
          .query("quoteCategoryOverrides")
          .withIndex("by_quote", (q) => q.eq("quoteId", member._id))
          .collect(),
      ]);
      out.push({
        _id: member._id,
        number: member.number,
        version: member.version ?? 1,
        status: member.status,
        archived: member.archived === true,
        isLatest: member.supersededById === undefined,
        netTotal: totalsFor(member, lines, overrides).netTotal,
      });
    }
    return out.sort((a, b) => a.version - b.version);
  },
});

/**
 * A copy of a quote to start another from — the same lines, figures and
 * terms, as a new quote of its own.
 *
 * Unlike a new version it is not a revision of the original: it takes a fresh
 * reference for today, is owned by whoever made it, and is left off any
 * production, since the usual reason to copy a quote is a similar job. It can
 * be made from an earlier version too, since copying changes nothing.
 */
export const duplicate = mutation({
  args: { id: v.id("quotes") },
  handler: async (ctx, args) => {
    const { identity } = await requireOrg(ctx);
    const { org, quote } = await loadQuote(ctx, args.id, { allowSuperseded: true });
    const number = await nextNumber(
      ctx,
      org._id,
      quote.clientName ?? quote.title ?? null
    );
    const base = quote.title?.trim() || quote.number;
    return await copyQuote(ctx, quote, {
      number,
      title: `${base} (copy)`,
      projectId: undefined,
      createdBy: identity.subject,
      ownerId: identity.subject,
    });
  },
});

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

function cleanTemplateText(name: string, description: string | undefined) {
  const templateName = name.trim();
  if (templateName.length === 0) throw new Error("Name the template");
  return { templateName, templateDescription: description?.trim() || undefined };
}

/**
 * Keeps a copy of a quote as a template, to start others from.
 *
 * A copy rather than the quote itself, so the quote stays where it is, on its
 * production and counted in its totals. The template is not for any client,
 * so it takes none, and it is on no production.
 */
export const saveAsTemplate = mutation({
  args: { id: v.id("quotes"), name: v.string(), description: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { identity } = await requireOrg(ctx);
    const { org, quote } = await loadQuote(ctx, args.id, { allowSuperseded: true });
    const text = cleanTemplateText(args.name, args.description);
    const number = await nextNumber(ctx, org._id, text.templateName);
    const templateId = await copyQuote(ctx, quote, {
      number,
      title: text.templateName,
      projectId: undefined,
      createdBy: identity.subject,
      ownerId: identity.subject,
    });
    await ctx.db.patch(templateId, {
      ...text,
      isTemplate: true,
      clientId: undefined,
      clientName: undefined,
      clientContact: undefined,
    });
    return templateId;
  },
});

/** Renames a template or rewrites what it says it is for. */
export const updateTemplate = mutation({
  args: { id: v.id("quotes"), name: v.string(), description: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const quote = await ctx.db.get(args.id);
    if (!quote || quote.orgId !== org._id || !quote.isTemplate) {
      throw new Error("Template not found");
    }
    const text = cleanTemplateText(args.name, args.description);
    await ctx.db.patch(args.id, { ...text, title: text.templateName });
    return null;
  },
});

/** The templates, by name, for choosing one when starting a quote. */
export const listTemplates = query({
  args: {},
  handler: async (ctx) => {
    const { org } = await requireOrg(ctx);
    const all = await ctx.db
      .query("quotes")
      .withIndex("by_org", (q) => q.eq("orgId", org._id))
      .collect();

    const out = [];
    for (const template of all.filter((q) => q.isTemplate === true && !q.supersededById)) {
      const [lines, overrides] = await Promise.all([
        ctx.db
          .query("quoteLines")
          .withIndex("by_quote", (q) => q.eq("quoteId", template._id))
          .collect(),
        ctx.db
          .query("quoteCategoryOverrides")
          .withIndex("by_quote", (q) => q.eq("quoteId", template._id))
          .collect(),
      ]);
      out.push({
        _id: template._id,
        number: template.number,
        name: template.templateName ?? template.title ?? template.number,
        description: template.templateDescription ?? null,
        pricedLineCount: lines.filter((l) => l.pax > 0 && l.unitAmount > 0).length,
        netTotal: totalsFor(template, lines, overrides).netTotal,
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  },
});

/** Writes a draft copy of a quote, its lines and its hand-set totals. */
async function copyQuote(
  ctx: MutationCtx,
  quote: Doc<"quotes">,
  changes: Pick<Doc<"quotes">, "number"> &
    Partial<
      Pick<
        Doc<"quotes">,
        "title" | "projectId" | "createdBy" | "ownerId" | "rootQuoteId" | "version"
      >
    >
): Promise<Id<"quotes">> {
  // Written out field by field rather than spread from the original: the
  // three timestamps say when *that* quote went out, and a copy of them on a
  // draft would be a lie the document tells about itself.
  const copyId = await ctx.db.insert("quotes", {
    orgId: quote.orgId,
    projectId: "projectId" in changes ? changes.projectId : quote.projectId,
    title: "title" in changes ? changes.title : quote.title,
    number: changes.number,
    rootQuoteId: changes.rootQuoteId,
    version: changes.version,
    status: "draft",
    quoteType: quote.quoteType,
    clientId: quote.clientId,
    clientName: quote.clientName,
    clientContact: quote.clientContact,
    createdBy: changes.createdBy ?? quote.createdBy,
    ownerId: changes.ownerId ?? quote.ownerId,
    producerName: quote.producerName,
    producerEmail: quote.producerEmail,
    producerPhone: quote.producerPhone,
    deliverables: quote.deliverables,
    caveats: quote.caveats,
    clientNotes: quote.clientNotes,
    internalNotes: quote.internalNotes,
    contingencyBp: quote.contingencyBp,
    profitBp: quote.profitBp,
    insuranceBp: quote.insuranceBp,
    vatBp: quote.vatBp,
    roundToPence: quote.roundToPence,
    discountPence: quote.discountPence,
    clientRateCardId: quote.clientRateCardId,
    rateCardLabel: quote.rateCardLabel,
  });

  await copyLines(ctx, quote._id, copyId);
  return copyId;
}

/** Copies one quote's lines and hand-set category totals onto another. */
/**
 * Costs recorded against a line of the earlier version follow that line onto
 * the new version, so the cost tracker still knows what each was spent on.
 */
async function moveCostsToNewVersion(
  ctx: MutationCtx,
  quote: Doc<"quotes">,
  copyId: Id<"quotes">
) {
  const projectId = quote.projectId;
  if (!projectId) return;
  const costs = (
    await ctx.db
      .query("projectCosts")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .collect()
  ).filter((cost) => cost.quoteLineId !== undefined);
  if (costs.length === 0) return;
  const keyOf = (line: Doc<"quoteLines">) =>
    `${line.category}|${line.section ?? ""}|${line.name}|${line.sortOrder ?? 0}`;
  const [oldLines, newLines] = await Promise.all(
    [quote._id, copyId].map((id) =>
      ctx.db
        .query("quoteLines")
        .withIndex("by_quote", (q) => q.eq("quoteId", id))
        .collect()
    )
  );
  const newByKey = new Map(newLines.map((line) => [keyOf(line), line._id]));
  const oldToNew = new Map(oldLines.map((line) => [line._id, newByKey.get(keyOf(line))]));
  for (const cost of costs) {
    const next = oldToNew.get(cost.quoteLineId!);
    if (next) await ctx.db.patch(cost._id, { quoteLineId: next });
  }
}

async function copyLines(ctx: MutationCtx, fromId: Id<"quotes">, copyId: Id<"quotes">) {
  for (const line of await ctx.db
    .query("quoteLines")
    .withIndex("by_quote", (q) => q.eq("quoteId", fromId))
    .collect()) {
    await ctx.db.insert("quoteLines", {
      orgId: line.orgId,
      quoteId: copyId,
      category: line.category,
      section: line.section,
      name: line.name,
      notes: line.notes,
      clientNotes: line.clientNotes,
      unit: line.unit,
      pax: line.pax,
      unitAmount: line.unitAmount,
      costPence: line.costPence,
      ratePence: line.ratePence,
      rateOverridden: line.rateOverridden,
      sortOrder: line.sortOrder,
    });
  }
  for (const o of await ctx.db
    .query("quoteCategoryOverrides")
    .withIndex("by_quote", (q) => q.eq("quoteId", fromId))
    .collect()) {
    await ctx.db.insert("quoteCategoryOverrides", {
      orgId: o.orgId,
      quoteId: copyId,
      category: o.category,
      totalPence: o.totalPence,
    });
  }
}

/**
 * Sets a category's total by hand, to land the quote on a round figure.
 *
 * Passing null takes the override off and puts the category back on the sum of
 * its lines.
 */
export const setCategoryTotal = mutation({
  args: {
    quoteId: v.id("quotes"),
    category: quoteCategoryValidator,
    totalPence: v.union(v.number(), v.null()),
  },
  handler: async (ctx, args) => {
    const { org } = await loadQuote(ctx, args.quoteId);
    const existing = await ctx.db
      .query("quoteCategoryOverrides")
      .withIndex("by_quote_category", (q) =>
        q.eq("quoteId", args.quoteId).eq("category", args.category)
      )
      .unique();

    if (args.totalPence === null) {
      if (existing) await ctx.db.delete(existing._id);
      return null;
    }
    if (!Number.isFinite(args.totalPence) || args.totalPence < 0) {
      throw new Error("A total has to be zero or more");
    }
    const totalPence = Math.round(args.totalPence);
    if (existing) await ctx.db.patch(existing._id, { totalPence });
    else {
      await ctx.db.insert("quoteCategoryOverrides", {
        orgId: org._id,
        quoteId: args.quoteId,
        category: args.category,
        totalPence,
      });
    }
    return null;
  },
});

/**
 * The line already on the quote for something, if there is one.
 *
 * Every rate card line is on the quote from the start, so pulling in the crew
 * or the kit should fill the line that is already there rather than add a
 * second one beside it — two Camera Op rows, one priced and one blank, is
 * worse than the retyping it was meant to save.
 */
function unfilledLineFor(
  lines: Doc<"quoteLines">[],
  name: string
): Doc<"quoteLines"> | undefined {
  const wanted = name.trim().toLowerCase();
  return lines.find(
    (line) =>
      line.name.trim().toLowerCase() === wanted &&
      (line.pax === 0 || line.unitAmount === 0)
  );
}

/**
 * Makes a quote's lines the rate card's lines again.
 *
 * For a quote that carries rows from an older version of the card — lines
 * whose names nothing on the card answers to any more. Anything priced is
 * kept whatever it is called, because that is somebody's work and possibly
 * a figure a client has already seen; an unpriced line that is not on the
 * card goes, and anything on the card that is missing arrives.
 */
export const rebuildLines = mutation({
  args: { id: v.id("quotes") },
  handler: async (ctx, args) => {
    const { org, quote } = await loadQuote(ctx, args.id);
    const [card, lines] = await Promise.all([
      ctx.db
        .query("rateCardItems")
        .withIndex("by_org", (q) => q.eq("orgId", org._id))
        .collect(),
      ctx.db
        .query("quoteLines")
        .withIndex("by_quote", (q) => q.eq("quoteId", args.id))
        .collect(),
    ]);

    const lineKey = (section: string | undefined, name: string) =>
      `${(section ?? "").trim().toLowerCase()}::${name.replace(/\s+/g, " ").trim().toLowerCase()}`;
    const standard = new Set(
      card.filter((i) => !i.archived).map((i) => lineKey(i.section, i.name))
    );

    let removed = 0;
    const kept = new Set<string>();
    for (const line of lines) {
      const key = lineKey(line.section, line.name);
      const priced = line.pax > 0 && line.unitAmount > 0;
      if (!priced && !standard.has(key)) {
        await ctx.db.delete(line._id);
        removed += 1;
        continue;
      }
      kept.add(key);
    }

    const margins = {
      contingencyBp: quote.contingencyBp,
      profitBp: quote.profitBp,
      insuranceBp: quote.insuranceBp,
    };
    let sortOrder = lines.reduce((max, line) => Math.max(max, line.sortOrder ?? 0), 0);
    let added = 0;
    const clientRates = await lookupForQuote(ctx, quote);
    for (const item of card
      .filter((i) => !i.archived)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))) {
      if (kept.has(lineKey(item.section, item.name))) continue;
      sortOrder += 1;
      added += 1;
      const priced = resolveRate(item, clientRates, margins, quote.roundToPence);
      await ctx.db.insert("quoteLines", {
        orgId: org._id,
        quoteId: args.id,
        category: item.category,
        section: item.section,
        name: item.name,
        notes: item.notes,
        unit: item.unit,
        pax: 0,
        unitAmount: 0,
        costPence: item.costPence,
        ratePence: priced.ratePence,
        rateOverridden: priced.fromClientCard ? true : undefined,
        sortOrder,
      });
    }
    return { removed, added };
  },
});

// ---------------------------------------------------------------------------
// Getting it to the client
// ---------------------------------------------------------------------------

/**
 * A short-lived link a headless browser can read the quote through.
 *
 * The client's copy is behind a login, and the renderer has no login. The
 * token is unguessable, single-purpose and expires in minutes, which is the
 * same bargain the call sheets make.
 */
export const createRenderToken = mutation({
  args: { id: v.id("quotes") },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const quote = await ctx.db.get(args.id);
    if (!quote || quote.orgId !== org._id) throw new Error("Quote not found");
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const token = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    await ctx.db.insert("renderTokens", {
      quoteId: args.id,
      token,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
    return { token };
  },
});

/** The quote behind a render token, for the page that is printed to PDF. */
export const getByRenderToken = query({
  args: { token: v.string() },
  handler: async (ctx, args): Promise<QuoteView | null> => {
    const row = await ctx.db
      .query("renderTokens")
      .withIndex("by_token", (q) => q.eq("token", args.token))
      .unique();
    if (!row || row.expiresAt < Date.now() || !row.quoteId) return null;
    const view = await readQuote(ctx, row.quoteId);
    // The page that is printed carries the quote in its own source, so what is
    // for the team alone is taken out here rather than trusted to the layout.
    return view ? { ...view, quote: { ...view.quote, internalNotes: undefined } } : null;
  },
});

/** Somewhere to put the rendered PDF before it is attached to an email. */
export const generateAttachmentUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    await requireOrg(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Emails the quote to the client with the PDF attached.
 *
 * The PDF is made in the browser and uploaded first, so there is one renderer
 * and what the client opens is what was on screen. Queuing the email does not
 * mark the quote sent: that happens in `deliverToClient` only after Resend
 * accepts it. A failure leaves the quote as it was.
 */
export const sendToClient = mutation({
  args: {
    id: v.id("quotes"),
    to: v.string(),
    message: v.optional(v.string()),
    fileId: v.id("_storage"),
    fileName: v.string(),
  },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const quote = await ctx.db.get(args.id);
    if (!quote || quote.orgId !== org._id) throw new Error("Quote not found");
    if (quote.isTemplate) throw new Error("A template cannot be sent. Start a quote from it first.");
    assertEditable(quote);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(args.to.trim())) {
      throw new Error("That does not look like an email address");
    }
    const sender = await senderOf(ctx);

    await ctx.scheduler.runAfter(0, internal.quotes.deliverToClient, {
      quoteId: args.id,
      orgName: org.name,
      to: args.to.trim(),
      message: args.message,
      fileId: args.fileId,
      fileName: args.fileName,
      // Whoever pressed send, not whoever raised the quote — a client
      // replying should reach the person who actually emailed them. The
      // producer named on the document is the fallback.
      fromName: sender.senderName ?? quote.producerName ?? undefined,
      fromEmail: sender.senderEmail ?? quote.producerEmail ?? undefined,
    });
    return null;
  },
});

/** Marks a quote sent once the email has actually gone out. */
export const markSent = internalMutation({
  args: { quoteId: v.id("quotes") },
  handler: async (ctx, args) => {
    const quote = await ctx.db.get(args.quoteId);
    if (!quote) return null;
    await ctx.db.patch(args.quoteId, {
      status: "sent",
      // The first time it went out. A later resend does not move the date.
      issuedAt: quote.issuedAt ?? Date.now(),
    });
    return null;
  },
});

export const deliverToClient = internalAction({
  args: {
    quoteId: v.id("quotes"),
    orgName: v.string(),
    to: v.string(),
    message: v.optional(v.string()),
    fileId: v.id("_storage"),
    fileName: v.string(),
    fromName: v.optional(v.string()),
    fromEmail: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<null> => {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) throw new Error("RESEND_API_KEY is not set on this deployment");

    const file = await ctx.storage.get(args.fileId);
    if (!file) throw new Error("The PDF was not there to send");
    const attachment = bytesToBase64(new Uint8Array(await file.arrayBuffer()));

    const quote = await ctx.runQuery(internal.quotes.numberFor, { id: args.quoteId });
    const result = await sendEmail({
      apiKey,
      to: [args.to],
      // In the producer's name, and a reply reaches them rather than us.
      from: fromLine(args.fromName),
      replyTo: args.fromEmail,
      subject: `Quote ${quote?.number ?? ""} from ${args.orgName}`.trim(),
      html: quoteEmail({
        orgName: args.orgName,
        fromName: args.fromName,
        message: args.message,
        number: quote?.number,
        title: quote?.title,
      }),
      attachments: [{ filename: args.fileName, content: attachment }],
    });
    if (!result.ok) throw new Error(result.error);

    await ctx.runMutation(internal.quotes.markSent, { quoteId: args.quoteId });

    // The upload was a courier, not a record: the quote is the record, and it
    // can be rendered again whenever anybody wants it.
    await ctx.storage.delete(args.fileId);
    return null;
  },
});

export const numberFor = internalQuery({
  args: { id: v.id("quotes") },
  handler: async (ctx, args) => {
    const quote = await ctx.db.get(args.id);
    if (!quote) return null;
    return { number: quote.number, title: quote.title };
  },
});

/** Resend takes base64; a quote is a few pages, so one pass is fine. */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Pulls the crew already booked on the production onto the quote.
 *
 * The rate card is matched by role, so a booked DoP arrives as the DoP line
 * with the DoP's cost on it. Anyone whose role is not on the card comes in at
 * their own day rate, and at zero if they have not got one — a line you can
 * see and price beats a person quietly left off.
 */
export const addCrewFromProject = mutation({
  args: { quoteId: v.id("quotes"), unitAmount: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { org, quote } = await loadQuote(ctx, args.quoteId);
    const projectId = quote.projectId;
    if (!projectId) throw new Error("Put this quote on a production first");
    const bookings = await ctx.db
      .query("projectCrew")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .collect();
    const card = await ctx.db
      .query("rateCardItems")
      .withIndex("by_org", (q) => q.eq("orgId", org._id))
      .collect();

    const existing = await ctx.db
      .query("quoteLines")
      .withIndex("by_quote", (q) => q.eq("quoteId", args.quoteId))
      .collect();
    let sortOrder = await nextSortOrder(ctx, args.quoteId);
    let added = 0;
    const clientRates = await lookupForQuote(ctx, quote);

    for (const booking of bookings) {
      const person = booking.personId ? await ctx.db.get(booking.personId) : null;
      const role = (booking.role ?? person?.role ?? "").trim();
      if (role.length === 0 && !person && !booking.name) continue;

      const match = card.find(
        (item) => !item.archived && item.name.toLowerCase() === role.toLowerCase()
      );
      const costPence = match?.costPence ?? Math.round((person?.dayRate ?? 0) * 100);
      const name = match?.name ?? role ?? person?.name ?? "Crew";
      const unitAmount = args.unitAmount ?? 1;

      const line = unfilledLineFor(existing, name);
      if (line) {
        await ctx.db.patch(line._id, {
          pax: line.pax > 0 ? line.pax + 1 : 1,
          unitAmount,
          // Who is actually booked, which the rate card cannot know.
          notes: person?.name ?? line.notes,
        });
        // So a second person in the same role adds to the count rather than
        // filling the line twice.
        line.pax = line.pax > 0 ? line.pax + 1 : 1;
        line.unitAmount = unitAmount;
      } else {
        const priced = resolveRate(
          { section: match?.section ?? "PRODUCTION CREW", name, costPence },
          clientRates,
          marginsOf(quote),
          quote.roundToPence
        );
        await ctx.db.insert("quoteLines", {
          orgId: org._id,
          quoteId: args.quoteId,
          category: match?.category ?? "production",
          section: match?.section ?? "PRODUCTION CREW",
          name,
          notes: person?.name,
          unit: match?.unit ?? "day",
          pax: 1,
          unitAmount,
          costPence,
          ratePence: priced.ratePence,
          rateOverridden: priced.fromClientCard ? true : undefined,
          sortOrder: sortOrder++,
        });
      }
      added++;
    }
    return { added };
  },
});

/**
 * Pulls the kit list onto the quote.
 *
 * Matched to the rate card by name, so an FX9 kit on the job arrives at the
 * FX9 kit's rate. A line already carrying a cost — something hired in — keeps
 * that cost, since it is what the job will actually pay.
 */
export const addKitFromProject = mutation({
  args: { quoteId: v.id("quotes"), unitAmount: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { org, quote } = await loadQuote(ctx, args.quoteId);
    const projectId = quote.projectId;
    if (!projectId) throw new Error("Put this quote on a production first");
    const kit = await ctx.db
      .query("projectEquipment")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .collect();
    const card = await ctx.db
      .query("rateCardItems")
      .withIndex("by_org", (q) => q.eq("orgId", org._id))
      .collect();

    const existing = await ctx.db
      .query("quoteLines")
      .withIndex("by_quote", (q) => q.eq("quoteId", args.quoteId))
      .collect();
    let sortOrder = await nextSortOrder(ctx, args.quoteId);
    let added = 0;
    const clientRates = await lookupForQuote(ctx, quote);

    for (const row of kit) {
      const match = card.find(
        (item) => !item.archived && item.name.toLowerCase() === row.item.trim().toLowerCase()
      );
      const costPence = match?.costPence ?? Math.round((row.cost ?? 0) * 100);
      const pax = row.quantity ?? 1;
      const unitAmount = args.unitAmount ?? 1;

      const line = unfilledLineFor(existing, row.item);
      if (line) {
        await ctx.db.patch(line._id, { pax, unitAmount, notes: row.notes ?? line.notes });
        line.pax = pax;
        line.unitAmount = unitAmount;
      } else {
        const priced = resolveRate(
          { section: match?.section ?? "EQUIPMENT", name: row.item, costPence },
          clientRates,
          marginsOf(quote),
          quote.roundToPence
        );
        await ctx.db.insert("quoteLines", {
          orgId: org._id,
          quoteId: args.quoteId,
          category: "equipment",
          section: match?.section ?? "EQUIPMENT",
          name: row.item,
          notes: row.notes,
          unit: match?.unit ?? "day",
          pax,
          unitAmount,
          costPence,
          ratePence: priced.ratePence,
          rateOverridden: priced.fromClientCard ? true : undefined,
          sortOrder: sortOrder++,
        });
      }
      added++;
    }
    return { added };
  },
});
