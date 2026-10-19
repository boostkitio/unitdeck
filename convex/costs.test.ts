/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const org = await ctx.db.insert("organisations", { name: "Klaxon", clerkOrgId: "org_a" });
    await ctx.db.insert("organisations", { name: "Someone else", clerkOrgId: "org_b" });
    const project = await ctx.db.insert("projects", {
      orgId: org,
      name: "Veeam docuseries",
      status: "pencilled",
    });
    return { org, project };
  });
  return {
    t,
    ids,
    asA: t.withIdentity({ subject: "user_a", org_id: "org_a" }),
    asB: t.withIdentity({ subject: "user_b", org_id: "org_b" }),
  };
}

/** A quote on the production with a crew line (£400 x 2 x 3 = £2,400 cost) and kit (£1,000). */
async function quoteWithBudget(asA: Awaited<ReturnType<typeof setup>>["asA"], projectId: never) {
  const quoteId = await asA.mutation(api.quotes.create, { projectId });
  const loaded = await asA.query(api.quotes.get, { id: quoteId });
  for (const line of loaded!.lines) await asA.mutation(api.quotes.removeLine, { id: line._id });
  const crew = await asA.mutation(api.quotes.addLine, {
    quoteId,
    category: "production",
    section: "PRODUCTION CREW",
    name: "Director of Photography",
    unit: "day",
    pax: 2,
    unitAmount: 3,
    costPence: 40000,
  });
  const kit = await asA.mutation(api.quotes.addLine, {
    quoteId,
    category: "equipment",
    section: "CAMERAS",
    name: "FX9",
    unit: "day",
    pax: 1,
    unitAmount: 1,
    costPence: 100000,
  });
  return { quoteId, crew, kit };
}

test("budget is the quote's cost by section, and actuals sit beside it", async () => {
  const { ids, asA } = await setup();
  const { crew } = await quoteWithBudget(asA, ids.project as never);

  await asA.mutation(api.costs.add, {
    projectId: ids.project,
    quoteLineId: crew,
    supplier: "Jo Bloggs",
    description: "DoP, two days",
    amountPence: 160000,
    incurredOn: "2026-10-01",
  });
  await asA.mutation(api.costs.add, {
    projectId: ids.project,
    category: "equipment",
    section: "CAMERAS",
    description: "Lens hire",
    amountPence: 120000,
  });

  const view = await asA.query(api.costs.forProject, { projectId: ids.project });
  expect(view.summary.budgetPence).toBe(240000 + 100000);
  expect(view.summary.actualPence).toBe(160000 + 120000);
  expect(view.summary.differencePence).toBe(340000 - 280000);

  const production = view.summary.categories.find((c) => c.category === "production")!;
  expect(production.sections).toEqual([
    { section: "PRODUCTION CREW", budgetPence: 240000, actualPence: 160000, differencePence: 80000 },
  ]);
  // Overspent: the lens hire was more than the kit budget.
  const equipment = view.summary.categories.find((c) => c.category === "equipment")!;
  expect(equipment.differencePence).toBe(-20000);
  // A cost against a line takes that line's category and section.
  expect(view.costs.find((c) => c.supplier === "Jo Bloggs")!.quoteLine).toBe(
    "Director of Photography"
  );
});

test("a cost in a section the quote lacks still counts, with no budget", async () => {
  const { ids, asA } = await setup();
  await quoteWithBudget(asA, ids.project as never);
  await asA.mutation(api.costs.add, {
    projectId: ids.project,
    category: "travel",
    section: "TAXIS",
    description: "Cab",
    amountPence: 4500,
  });
  const view = await asA.query(api.costs.forProject, { projectId: ids.project });
  const travel = view.summary.categories.find((c) => c.category === "travel")!;
  expect(travel.sections[0]).toMatchObject({ section: "TAXIS", budgetPence: 0, actualPence: 4500 });
});

test("the accepted quote is the budget, and another can be chosen", async () => {
  const { ids, asA } = await setup();
  const first = await quoteWithBudget(asA, ids.project as never);
  const second = await quoteWithBudget(asA, ids.project as never);
  await asA.mutation(api.quotes.update, { id: first.quoteId, status: "accepted" });

  const view = await asA.query(api.costs.forProject, { projectId: ids.project });
  expect(view.quote!._id).toBe(first.quoteId);
  expect(view.quotes).toHaveLength(2);

  const other = await asA.query(api.costs.forProject, {
    projectId: ids.project,
    quoteId: second.quoteId,
  });
  expect(other.quote!._id).toBe(second.quoteId);
});

test("costs work with no quote at all", async () => {
  const { ids, asA } = await setup();
  await asA.mutation(api.costs.add, {
    projectId: ids.project,
    category: "post",
    description: "Colour grade",
    amountPence: 50000,
  });
  const view = await asA.query(api.costs.forProject, { projectId: ids.project });
  expect(view.quote).toBeNull();
  expect(view.summary.budgetPence).toBe(0);
  expect(view.summary.actualPence).toBe(50000);
});

test("costs can be edited and removed, and need a description and a real date", async () => {
  const { ids, asA } = await setup();
  const id = await asA.mutation(api.costs.add, {
    projectId: ids.project,
    category: "post",
    description: "Grade",
    amountPence: 1000,
  });
  await asA.mutation(api.costs.update, {
    id,
    category: "post",
    description: "Grade, final",
    amountPence: 2500,
    incurredOn: "2026-10-05",
  });
  let view = await asA.query(api.costs.forProject, { projectId: ids.project });
  expect(view.costs[0]).toMatchObject({ description: "Grade, final", amountPence: 2500 });

  await expect(
    asA.mutation(api.costs.add, {
      projectId: ids.project,
      category: "post",
      description: "  ",
      amountPence: 1,
    })
  ).rejects.toThrow(/what the cost was for/);
  await expect(
    asA.mutation(api.costs.add, {
      projectId: ids.project,
      category: "post",
      description: "x",
      amountPence: 1,
      incurredOn: "5 October",
    })
  ).rejects.toThrow(/date/);

  await asA.mutation(api.costs.remove, { id });
  view = await asA.query(api.costs.forProject, { projectId: ids.project });
  expect(view.costs).toHaveLength(0);
});

test("another organisation cannot see, change or add to a production's costs", async () => {
  const { ids, asA, asB } = await setup();
  const id = await asA.mutation(api.costs.add, {
    projectId: ids.project,
    category: "post",
    description: "Grade",
    amountPence: 1000,
  });

  await expect(asB.query(api.costs.forProject, { projectId: ids.project })).rejects.toThrow();
  await expect(
    asB.mutation(api.costs.add, {
      projectId: ids.project,
      category: "post",
      description: "Sneaky",
      amountPence: 1,
    })
  ).rejects.toThrow();
  await expect(asB.mutation(api.costs.remove, { id })).rejects.toThrow();
  await expect(
    asB.mutation(api.costs.update, { id, category: "post", description: "x", amountPence: 1 })
  ).rejects.toThrow();
});

test("a cost cannot be linked to a line on another production's quote", async () => {
  const { t, ids, asA } = await setup();
  const { crew } = await quoteWithBudget(asA, ids.project as never);
  const otherProject = await t.run((ctx) =>
    ctx.db.insert("projects", { orgId: ids.org, name: "Other", status: "pencilled" })
  );
  await expect(
    asA.mutation(api.costs.add, {
      projectId: otherProject,
      quoteLineId: crew,
      description: "Wrong job",
      amountPence: 1,
    })
  ).rejects.toThrow(/not on a quote/);
});

test("an earlier version of a quote is not the budget, even if it was accepted", async () => {
  const { ids, asA } = await setup();
  const first = await quoteWithBudget(asA, ids.project as never);
  await asA.mutation(api.quotes.update, { id: first.quoteId, status: "accepted" });
  const latest = await asA.mutation(api.quotes.newVersion, { id: first.quoteId });

  const view = await asA.query(api.costs.forProject, { projectId: ids.project });
  expect(view.quote!._id).toBe(latest);
  expect(view.quotes.map((q: { _id: string }) => q._id)).toEqual([latest]);
});

test("a cost against a quote line stays linked when the quote gets a new version", async () => {
  const { ids, asA } = await setup();
  const { quoteId, crew } = await quoteWithBudget(asA, ids.project as never);
  await asA.mutation(api.costs.add, {
    projectId: ids.project,
    quoteLineId: crew,
    description: "DoP, two days",
    amountPence: 160000,
  });

  await asA.mutation(api.quotes.newVersion, { id: quoteId });

  const view = await asA.query(api.costs.forProject, { projectId: ids.project });
  expect(view.costs[0].quoteLine).toBe("Director of Photography");
});
