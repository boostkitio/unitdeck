/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { canApproveRateCard, lineKey, resolveRate } from "./lib/clientRates";
import { isOrgAdmin } from "./lib/auth";

const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const org = await ctx.db.insert("organisations", { name: "Klaxon", clerkOrgId: "org_a" });
    await ctx.db.insert("organisations", { name: "Someone else", clerkOrgId: "org_b" });
    const client = await ctx.db.insert("clients", { orgId: org, name: "Veeam" });
    const other = await ctx.db.insert("clients", { orgId: org, name: "Acme" });
    const dop = await ctx.db.insert("rateCardItems", {
      orgId: org,
      category: "production",
      section: "PRODUCTION CREW",
      name: "Director of Photography",
      unit: "day",
      costPence: 40000,
    });
    const gaffer = await ctx.db.insert("rateCardItems", {
      orgId: org,
      category: "production",
      section: "PRODUCTION CREW",
      name: "Gaffer",
      unit: "day",
      costPence: 30000,
    });
    return { org, client, other, dop, gaffer };
  });
  return {
    t,
    ids,
    asMember: t.withIdentity({ subject: "user_member", org_id: "org_a", org_role: "org:basic_member" }),
    asAdmin: t.withIdentity({ subject: "user_admin", org_id: "org_a", org_role: "org:admin" }),
    asNewAdmin: t.withIdentity({ subject: "user_admin2", o: { id: "org_a", rol: "admin" } }),
    asB: t.withIdentity({ subject: "user_b", org_id: "org_b", org_role: "org:admin" }),
  };
}

const lineNamed = (loaded: { lines: { name: string; ratePence: number }[] } | null, name: string) =>
  loaded!.lines.find((l) => l.name === name)!;

test("rate resolution: an override wins, anything else is cost plus margins", () => {
  const overrides = new Map([[lineKey("PRODUCTION CREW", "Gaffer"), 25000]]);
  const margins = { contingencyBp: 1000, profitBp: 1000, insuranceBp: 30 };

  expect(
    resolveRate({ section: "production crew", name: " gaffer ", costPence: 30000 }, overrides, margins, 500)
  ).toEqual({ ratePence: 25000, fromClientCard: true });
  // 400.00 x 1.203 = 481.20, rounded up to the next five pounds.
  expect(
    resolveRate({ section: "PRODUCTION CREW", name: "DoP", costPence: 40000 }, overrides, margins, 500)
  ).toEqual({ ratePence: 48500, fromClientCard: false });
  expect(
    resolveRate({ section: "PRODUCTION CREW", name: "Gaffer", costPence: 30000 }, null, margins, 500)
      .fromClientCard
  ).toBe(false);
});

test("the approval rule: admins approve, members do not", () => {
  expect(canApproveRateCard(true)).toBe(true);
  expect(canApproveRateCard(false)).toBe(false);
  expect(isOrgAdmin({ org_role: "org:admin" })).toBe(true);
  expect(isOrgAdmin({ o: { id: "org_x", rol: "admin" } })).toBe(true);
  expect(isOrgAdmin({ org_role: "org:basic_member" })).toBe(false);
  expect(isOrgAdmin({ o: { id: "org_x", rol: "member" } })).toBe(false);
  expect(isOrgAdmin({})).toBe(false);
});

test("anyone can draft a card, only an admin can approve it, and a draft prices nothing", async () => {
  const { ids, asMember, asAdmin, asNewAdmin } = await setup();

  await asMember.mutation(api.clientRateCards.setRate, {
    clientId: ids.client,
    itemId: ids.gaffer,
    ratePence: 25000,
  });
  let view = await asMember.query(api.clientRateCards.get, { clientId: ids.client });
  expect(view.card!.status).toBe("draft");
  expect(view.overrides).toHaveLength(1);
  expect(await asMember.query(api.clientRateCards.access, {})).toEqual({ canApprove: false });
  expect(await asAdmin.query(api.clientRateCards.access, {})).toEqual({ canApprove: true });

  await expect(
    asMember.mutation(api.clientRateCards.approve, { clientId: ids.client })
  ).rejects.toThrow(/admin/);

  // Still a draft, so a new quote for this client uses the main card.
  const draftQuote = await asMember.mutation(api.quotes.create, { clientId: ids.client });
  const draftLoaded = await asMember.query(api.quotes.get, { id: draftQuote });
  expect(lineNamed(draftLoaded, "Gaffer").ratePence).toBe(36500); // 300 x 1.203 = 360.90, up to the next five pounds
  expect(draftLoaded!.quote.rateCardLabel).toBeUndefined();

  await asNewAdmin.mutation(api.clientRateCards.approve, { clientId: ids.client });
  view = await asMember.query(api.clientRateCards.get, { clientId: ids.client });
  expect(view.card!.status).toBe("approved");
  expect(view.card!.approvedBy).toBe("user_admin2");
});

test("a quote for a client with an approved card uses the override rates and says so", async () => {
  const { ids, asMember, asAdmin } = await setup();
  await asMember.mutation(api.clientRateCards.setRate, {
    clientId: ids.client,
    itemId: ids.gaffer,
    ratePence: 25000,
  });
  await asAdmin.mutation(api.clientRateCards.approve, { clientId: ids.client });

  const quoteId = await asMember.mutation(api.quotes.create, { clientId: ids.client });
  const loaded = await asMember.query(api.quotes.get, { id: quoteId });
  expect(lineNamed(loaded, "Gaffer").ratePence).toBe(25000);
  // The cost is still the main card's: only the price to the client moves.
  expect(loaded!.lines.find((l) => l.name === "Gaffer")!.costPence).toBe(30000);
  expect(lineNamed(loaded, "Director of Photography").ratePence).toBe(48500);
  expect(loaded!.quote.rateCardLabel).toBe("Veeam client rates");

  const note = await asMember.query(api.clientRateCards.forQuote, { quoteId });
  expect(note).toMatchObject({ appliedLabel: "Veeam client rates", appliedLive: true });

  // Lines added later come out at the client rate too.
  await asMember.mutation(api.quotes.removeLine, {
    id: loaded!.lines.find((l) => l.name === "Gaffer")!._id,
  });
  await asMember.mutation(api.quotes.addFromRateCard, { quoteId, itemIds: [ids.gaffer] });
  const again = await asMember.query(api.quotes.get, { id: quoteId });
  expect(lineNamed(again, "Gaffer").ratePence).toBe(25000);

  // Changing the margins moves everything except the lines the card sets.
  await asMember.mutation(api.quotes.update, { id: quoteId, profitBp: 2000 });
  await asMember.mutation(api.quotes.repriceLines, { quoteId });
  const repriced = await asMember.query(api.quotes.get, { id: quoteId });
  expect(lineNamed(repriced, "Gaffer").ratePence).toBe(25000);
  expect(lineNamed(repriced, "Director of Photography").ratePence).toBeGreaterThan(48500);
});

test("editing an approved card sends it back to draft; a quote already made keeps its rates", async () => {
  const { ids, asMember, asAdmin } = await setup();
  await asMember.mutation(api.clientRateCards.setRate, {
    clientId: ids.client,
    itemId: ids.gaffer,
    ratePence: 25000,
  });
  await asAdmin.mutation(api.clientRateCards.approve, { clientId: ids.client });
  const quoteId = await asMember.mutation(api.quotes.create, { clientId: ids.client });

  await asMember.mutation(api.clientRateCards.setRate, {
    clientId: ids.client,
    itemId: ids.dop,
    ratePence: 45000,
  });
  const view = await asMember.query(api.clientRateCards.get, { clientId: ids.client });
  expect(view.card!.status).toBe("draft");
  expect(view.card!.approvedBy).toBeNull();

  const loaded = await asMember.query(api.quotes.get, { id: quoteId });
  expect(lineNamed(loaded, "Gaffer").ratePence).toBe(25000); // a sent quote never changes
  const note = await asMember.query(api.clientRateCards.forQuote, { quoteId });
  expect(note!.appliedLive).toBe(false);

  // A new quote for the client now uses the main card until it is re-approved.
  const next = await asMember.mutation(api.quotes.create, { clientId: ids.client });
  const nextLoaded = await asMember.query(api.quotes.get, { id: next });
  expect(lineNamed(nextLoaded, "Director of Photography").ratePence).toBe(48500);
});

test("there is one card per client, and clearing the last rate leaves nothing to approve", async () => {
  const { ids, asMember, asAdmin } = await setup();
  await asMember.mutation(api.clientRateCards.setRate, {
    clientId: ids.client,
    itemId: ids.gaffer,
    ratePence: 25000,
  });
  await asMember.mutation(api.clientRateCards.setRate, {
    clientId: ids.client,
    itemId: ids.dop,
    ratePence: 45000,
  });
  await asMember.mutation(api.clientRateCards.setRate, {
    clientId: ids.client,
    itemId: ids.gaffer,
    ratePence: 26000,
  });
  const list = await asMember.query(api.clientRateCards.list, {});
  expect(list).toHaveLength(1);
  expect(list[0].overrideCount).toBe(2);

  await asMember.mutation(api.clientRateCards.clearRate, { clientId: ids.client, itemId: ids.gaffer });
  await asMember.mutation(api.clientRateCards.clearRate, { clientId: ids.client, itemId: ids.dop });
  await expect(
    asAdmin.mutation(api.clientRateCards.approve, { clientId: ids.client })
  ).rejects.toThrow(/at least one rate/);
});

test("applying a card to an existing quote re-prices its lines but not hand-typed ones", async () => {
  const { ids, asMember, asAdmin } = await setup();
  const quoteId = await asMember.mutation(api.quotes.create, { clientId: ids.client });
  const before = await asMember.query(api.quotes.get, { id: quoteId });
  const dopLine = before!.lines.find((l) => l.name === "Director of Photography")!;
  await asMember.mutation(api.quotes.updateLine, { id: dopLine._id, ratePence: 50000 });

  await asMember.mutation(api.clientRateCards.setRate, {
    clientId: ids.client,
    itemId: ids.gaffer,
    ratePence: 25000,
  });
  await asMember.mutation(api.clientRateCards.setRate, {
    clientId: ids.client,
    itemId: ids.dop,
    ratePence: 45000,
  });
  await expect(
    asMember.mutation(api.clientRateCards.applyToQuote, { quoteId })
  ).rejects.toThrow(/no approved rate card/);
  await asAdmin.mutation(api.clientRateCards.approve, { clientId: ids.client });

  const offered = await asMember.query(api.clientRateCards.forQuote, { quoteId });
  expect(offered!.availableId).not.toBeNull();
  expect(offered!.appliedLabel).toBeNull();

  const result = await asMember.mutation(api.clientRateCards.applyToQuote, { quoteId });
  expect(result.changed).toBe(1);
  const after = await asMember.query(api.quotes.get, { id: quoteId });
  expect(lineNamed(after, "Gaffer").ratePence).toBe(25000);
  expect(lineNamed(after, "Director of Photography").ratePence).toBe(50000); // typed by hand
  expect(after!.quote.rateCardLabel).toBe("Veeam client rates");
});

test("a card is private to its organisation", async () => {
  const { ids, asMember, asB } = await setup();
  await asMember.mutation(api.clientRateCards.setRate, {
    clientId: ids.client,
    itemId: ids.gaffer,
    ratePence: 25000,
  });
  await expect(asB.query(api.clientRateCards.get, { clientId: ids.client })).rejects.toThrow();
  await expect(
    asB.mutation(api.clientRateCards.setRate, {
      clientId: ids.client,
      itemId: ids.gaffer,
      ratePence: 1,
    })
  ).rejects.toThrow();
  await expect(
    asB.mutation(api.clientRateCards.approve, { clientId: ids.client })
  ).rejects.toThrow();
  expect(await asB.query(api.clientRateCards.list, {})).toEqual([]);
});

test("only an admin can delete an approved card", async () => {
  const { ids, asMember, asAdmin } = await setup();
  await asMember.mutation(api.clientRateCards.setRate, {
    clientId: ids.client,
    itemId: ids.gaffer,
    ratePence: 25000,
  });
  await asAdmin.mutation(api.clientRateCards.approve, { clientId: ids.client });
  await expect(
    asMember.mutation(api.clientRateCards.remove, { clientId: ids.client })
  ).rejects.toThrow(/admin/);
  await asAdmin.mutation(api.clientRateCards.remove, { clientId: ids.client });
  expect(await asAdmin.query(api.clientRateCards.list, {})).toEqual([]);
});

test("a client card cannot be applied to an earlier version of a quote", async () => {
  const { ids, asMember, asAdmin } = await setup();
  const quoteId = await asMember.mutation(api.quotes.create, { clientId: ids.client });
  await asMember.mutation(api.clientRateCards.setRate, {
    clientId: ids.client,
    itemId: ids.gaffer,
    ratePence: 25000,
  });
  await asAdmin.mutation(api.clientRateCards.approve, { clientId: ids.client });
  await asMember.mutation(api.quotes.newVersion, { id: quoteId });

  await expect(
    asMember.mutation(api.clientRateCards.applyToQuote, { quoteId })
  ).rejects.toThrow(/earlier version/);
});

test("a template saved from one client's quote does not carry that client's rates to another", async () => {
  const { ids, asMember, asAdmin } = await setup();
  await asMember.mutation(api.clientRateCards.setRate, {
    clientId: ids.client,
    itemId: ids.gaffer,
    ratePence: 25000,
  });
  await asAdmin.mutation(api.clientRateCards.approve, { clientId: ids.client });
  const source = await asMember.mutation(api.quotes.create, { clientId: ids.client });
  const sourceQuote = await asMember.query(api.quotes.get, { id: source });
  const dopLine = sourceQuote!.lines.find((l) => l.name === "Director of Photography")!;
  await asMember.mutation(api.quotes.updateLine, { id: dopLine._id, ratePence: 50000 });
  const template = await asMember.mutation(api.quotes.saveAsTemplate, { id: source, name: "Crew day" });

  const forOther = await asMember.mutation(api.quotes.create, {
    clientId: ids.other,
    templateId: template,
  });
  const loaded = await asMember.query(api.quotes.get, { id: forOther });
  // Veeam's £250 Gaffer goes back to cost plus margins for Acme.
  expect(lineNamed(loaded, "Gaffer").ratePence).not.toBe(25000);
  // A rate typed by hand on the template stays.
  expect(lineNamed(loaded, "Director of Photography").ratePence).toBe(50000);

  const forVeeam = await asMember.mutation(api.quotes.create, {
    clientId: ids.client,
    templateId: template,
  });
  expect(lineNamed(await asMember.query(api.quotes.get, { id: forVeeam }), "Gaffer").ratePence).toBe(25000);
});

test("a template has no versions", async () => {
  const { asMember } = await setup();
  const source = await asMember.mutation(api.quotes.create, {});
  const template = await asMember.mutation(api.quotes.saveAsTemplate, { id: source, name: "Crew day" });
  await expect(asMember.mutation(api.quotes.newVersion, { id: template })).rejects.toThrow(/template/);
});
