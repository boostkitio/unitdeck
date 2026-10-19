/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const org = await ctx.db.insert("organisations", { name: "Org A", clerkOrgId: "org_a" });
    const project = await ctx.db.insert("projects", {
      orgId: org,
      name: "Brand film",
      status: "pre_production",
    });
    return { org, project };
  });
  return { t, ids, asA: t.withIdentity({ subject: "user_a", org_id: "org_a" }) };
}

test("equipment starts as needed and can be confirmed", async () => {
  const { ids, asA } = await setup();

  const id = await asA.mutation(api.projectEquipment.add, {
    projectId: ids.project,
    item: "Ronin gimbal",
    quantity: 2,
  });

  let rows = await asA.query(api.projectEquipment.listForProject, { projectId: ids.project });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ item: "Ronin gimbal", quantity: 2, status: "needed" });

  await asA.mutation(api.projectEquipment.update, { id, status: "confirmed" });
  rows = await asA.query(api.projectEquipment.listForProject, { projectId: ids.project });
  expect(rows[0].status).toBe("confirmed");
});

test("an added item defaults to the hire-in list, still needed", async () => {
  const { ids, asA } = await setup();

  await asA.mutation(api.projectEquipment.add, { projectId: ids.project, item: "1.2k HMI" });

  const rows = await asA.query(api.projectEquipment.listForProject, { projectId: ids.project });
  expect(rows[0]).toMatchObject({ section: "additional", status: "needed" });
});

test("kit added to the standard list lands confirmed", async () => {
  const { ids, asA } = await setup();

  await asA.mutation(api.projectEquipment.add, {
    projectId: ids.project,
    item: "Sony FX9",
    section: "equipment",
  });

  const rows = await asA.query(api.projectEquipment.listForProject, { projectId: ids.project });
  // It is your own kit — nothing to chase.
  expect(rows[0]).toMatchObject({ section: "equipment", status: "confirmed" });
});

test("a line can be moved between the two lists", async () => {
  const { ids, asA } = await setup();

  const id = await asA.mutation(api.projectEquipment.add, {
    projectId: ids.project,
    item: "Ronin gimbal",
  });
  await asA.mutation(api.projectEquipment.update, { id, section: "equipment" });

  const rows = await asA.query(api.projectEquipment.listForProject, { projectId: ids.project });
  expect(rows[0].section).toBe("equipment");
});

test("a row written before the split reads as additional", async () => {
  const { t, ids, asA } = await setup();

  // No section field at all, as older rows have.
  await t.run(async (ctx) => {
    const project = (await ctx.db.get(ids.project))!;
    await ctx.db.insert("projectEquipment", {
      orgId: project.orgId,
      projectId: ids.project,
      item: "Walkie set",
      status: "needed",
    });
  });

  const rows = await asA.query(api.projectEquipment.listForProject, { projectId: ids.project });
  expect(rows[0].section).toBe("additional");
});

test("a blank item or a quantity below one is rejected", async () => {
  const { ids, asA } = await setup();

  await expect(
    asA.mutation(api.projectEquipment.add, { projectId: ids.project, item: "   " }),
  ).rejects.toThrow(/Name the equipment/);

  await expect(
    asA.mutation(api.projectEquipment.add, {
      projectId: ids.project,
      item: "Tripod",
      quantity: 0,
    }),
  ).rejects.toThrow(/at least 1/);

  expect(
    await asA.query(api.projectEquipment.listForProject, { projectId: ids.project }),
  ).toEqual([]);
});

test("clearing the quantity leaves the item in place", async () => {
  const { ids, asA } = await setup();
  const id = await asA.mutation(api.projectEquipment.add, {
    projectId: ids.project,
    item: "Walkie set",
    quantity: 6,
  });

  await asA.mutation(api.projectEquipment.update, { id, quantity: null });

  const rows = await asA.query(api.projectEquipment.listForProject, { projectId: ids.project });
  expect(rows[0].item).toBe("Walkie set");
  expect(rows[0].quantity).toBeUndefined();
});

test("another org cannot see or change a project's equipment", async () => {
  const { t, ids, asA } = await setup();
  const id = await asA.mutation(api.projectEquipment.add, {
    projectId: ids.project,
    item: "Ronin gimbal",
  });

  await t.run(async (ctx) => {
    await ctx.db.insert("organisations", { name: "Org B", clerkOrgId: "org_b" });
  });
  const asB = t.withIdentity({ subject: "user_b", org_id: "org_b" });

  expect(
    await asB.query(api.projectEquipment.listForProject, { projectId: ids.project }),
  ).toEqual([]);
  await expect(
    asB.mutation(api.projectEquipment.update, { id, status: "confirmed" }),
  ).rejects.toThrow();
  await expect(asB.mutation(api.projectEquipment.remove, { id })).rejects.toThrow();
});

test("kit picked from the inventory names itself and brings its department", async () => {
  const { t, ids, asA } = await setup();
  const equipmentId = await t.run(async (ctx) => {
    const project = (await ctx.db.get(ids.project))!;
    return await ctx.db.insert("equipment", {
      orgId: project.orgId,
      item: "Sony FX9",
      dept: "Camera",
      serialNumber: "FX9-001",
    });
  });

  await asA.mutation(api.projectEquipment.add, {
    projectId: ids.project,
    equipmentId,
    section: "equipment",
  });

  const rows = await asA.query(api.projectEquipment.listForProject, { projectId: ids.project });
  // No name typed: it comes from the kit, department and all.
  expect(rows[0]).toMatchObject({
    item: "Sony FX9",
    dept: "Camera",
    equipmentId,
    section: "equipment",
    status: "confirmed",
  });
});

test("a typed name wins over the inventory one", async () => {
  const { t, ids, asA } = await setup();
  const equipmentId = await t.run(async (ctx) => {
    const project = (await ctx.db.get(ids.project))!;
    return await ctx.db.insert("equipment", { orgId: project.orgId, item: "Sony FX9" });
  });

  await asA.mutation(api.projectEquipment.add, {
    projectId: ids.project,
    equipmentId,
    item: "Sony FX9 (B camera)",
  });

  const rows = await asA.query(api.projectEquipment.listForProject, { projectId: ids.project });
  expect(rows[0].item).toBe("Sony FX9 (B camera)");
});

test("a line still needs a name when there is no kit to take one from", async () => {
  const { ids, asA } = await setup();
  await expect(
    asA.mutation(api.projectEquipment.add, { projectId: ids.project }),
  ).rejects.toThrow(/Name the equipment/);
});

test("another org's kit cannot be added to a project", async () => {
  const { t, ids, asA } = await setup();
  const theirs = await t.run(async (ctx) => {
    const orgB = await ctx.db.insert("organisations", { name: "Org B", clerkOrgId: "org_b" });
    return await ctx.db.insert("equipment", { orgId: orgB, item: "Their FX9" });
  });

  await expect(
    asA.mutation(api.projectEquipment.add, { projectId: ids.project, equipmentId: theirs }),
  ).rejects.toThrow(/Equipment not found/);
});

/** A second production, so the two can compete for the same kit. */
async function setupClash() {
  const base = await setup();
  const extra = await base.t.run(async (ctx) => {
    const project = (await ctx.db.get(base.ids.project))!;
    const other = await ctx.db.insert("projects", {
      orgId: project.orgId,
      name: "Music video",
      status: "pencilled",
    });
    return { orgId: project.orgId, other };
  });
  return { ...base, extra };
}

/** Adds `count` identical pieces of kit to the company inventory. */
async function own(
  t: Awaited<ReturnType<typeof setup>>["t"],
  orgId: Id<"organisations">,
  item: string,
  count: number,
) {
  await t.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      await ctx.db.insert("equipment", { orgId, item, dept: "Camera" });
    }
  });
}

async function shootOn(
  t: Awaited<ReturnType<typeof setup>>["t"],
  orgId: Id<"organisations">,
  projectId: Id<"projects">,
  date: string,
) {
  await t.run(async (ctx) => {
    await ctx.db.insert("shootDays", { orgId, projectId, date, locationIds: [] });
  });
}

test("two productions wanting the one camera on the same day is a clash", async () => {
  const { t, ids, asA, extra } = await setupClash();
  await own(t, extra.orgId, "Sony FX9", 1);
  await shootOn(t, extra.orgId, ids.project, "2026-09-01");
  await shootOn(t, extra.orgId, extra.other, "2026-09-01");
  await asA.mutation(api.projectEquipment.add, { projectId: ids.project, item: "Sony FX9" });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, item: "Sony FX9" });

  const clashes = await asA.query(api.projectEquipment.clashesForProject, {
    projectId: ids.project,
  });

  expect(clashes).toHaveLength(1);
  expect(clashes[0]).toMatchObject({ item: "Sony FX9", stock: 1, mine: 1 });
  expect(clashes[0].others[0]).toMatchObject({
    projectName: "Music video",
    status: "pencilled",
    count: 1,
    dates: ["2026-09-01"],
  });
});

test("kit typed by hand clashes just as kit picked from the list does", async () => {
  // The whole reason the previous version under-reported: it only saw lines
  // that pointed at an inventory row, and most of a real list does not.
  const { t, ids, asA, extra } = await setupClash();
  await own(t, extra.orgId, "Sony FX9", 1);
  await shootOn(t, extra.orgId, ids.project, "2026-09-01");
  await shootOn(t, extra.orgId, extra.other, "2026-09-01");
  await asA.mutation(api.projectEquipment.add, { projectId: ids.project, item: "  sony fx9 " });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, item: "SONY FX9" });

  const clashes = await asA.query(api.projectEquipment.clashesForProject, {
    projectId: ids.project,
  });
  expect(clashes).toHaveLength(1);
});

test("two of a thing you own two of is not a clash", async () => {
  const { t, ids, asA, extra } = await setupClash();
  await own(t, extra.orgId, "Tripod", 2);
  await shootOn(t, extra.orgId, ids.project, "2026-09-01");
  await shootOn(t, extra.orgId, extra.other, "2026-09-01");
  await asA.mutation(api.projectEquipment.add, { projectId: ids.project, item: "Tripod" });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, item: "Tripod" });

  // Two productions each taking one of the two tripods is how kit is meant
  // to be used, and calling it a clash is what made the list meaningless.
  expect(
    await asA.query(api.projectEquipment.clashesForProject, { projectId: ids.project }),
  ).toEqual([]);
});

test("a third production asking for the second tripod is a clash", async () => {
  const { t, ids, asA, extra } = await setupClash();
  await own(t, extra.orgId, "Tripod", 2);
  const third = await t.run(async (ctx) =>
    ctx.db.insert("projects", { orgId: extra.orgId, name: "Doc", status: "confirmed" }),
  );
  for (const projectId of [ids.project, extra.other, third]) {
    await shootOn(t, extra.orgId, projectId, "2026-09-01");
    await asA.mutation(api.projectEquipment.add, { projectId, item: "Tripod" });
  }

  const clashes = await asA.query(api.projectEquipment.clashesForProject, {
    projectId: ids.project,
  });
  expect(clashes).toHaveLength(1);
  expect(clashes[0].stock).toBe(2);
  expect(clashes[0].others).toHaveLength(2);
});

test("quantity counts, not just the number of lines", async () => {
  const { t, ids, asA, extra } = await setupClash();
  await own(t, extra.orgId, "Sandbag", 4);
  await shootOn(t, extra.orgId, ids.project, "2026-09-01");
  await shootOn(t, extra.orgId, extra.other, "2026-09-01");
  await asA.mutation(api.projectEquipment.add, {
    projectId: ids.project,
    item: "Sandbag",
    quantity: 3,
  });
  await asA.mutation(api.projectEquipment.add, {
    projectId: extra.other,
    item: "Sandbag",
    quantity: 2,
  });

  const clashes = await asA.query(api.projectEquipment.clashesForProject, {
    projectId: ids.project,
  });
  expect(clashes).toHaveLength(1);
  expect(clashes[0]).toMatchObject({ stock: 4, mine: 3 });
  expect(clashes[0].others[0].count).toBe(2);
});

test("kit you do not own cannot run out", async () => {
  const { t, ids, asA, extra } = await setupClash();
  await shootOn(t, extra.orgId, ids.project, "2026-09-01");
  await shootOn(t, extra.orgId, extra.other, "2026-09-01");
  // Nothing in the inventory called this: it is hired in, and there is no
  // fixed number of those.
  await asA.mutation(api.projectEquipment.add, { projectId: ids.project, item: "1.2k HMI" });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, item: "1.2k HMI" });

  expect(
    await asA.query(api.projectEquipment.clashesForProject, { projectId: ids.project }),
  ).toEqual([]);
});

test("the same kit on different days is not a clash", async () => {
  const { t, ids, asA, extra } = await setupClash();
  await own(t, extra.orgId, "Sony FX9", 1);
  await shootOn(t, extra.orgId, ids.project, "2026-09-01");
  await shootOn(t, extra.orgId, extra.other, "2026-09-02");
  await asA.mutation(api.projectEquipment.add, { projectId: ids.project, item: "Sony FX9" });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, item: "Sony FX9" });

  expect(
    await asA.query(api.projectEquipment.clashesForProject, { projectId: ids.project }),
  ).toEqual([]);
});

test("an archived production is not competing for anything", async () => {
  const { t, ids, asA, extra } = await setupClash();
  await own(t, extra.orgId, "Sony FX9", 1);
  await shootOn(t, extra.orgId, ids.project, "2026-09-01");
  await shootOn(t, extra.orgId, extra.other, "2026-09-01");
  await asA.mutation(api.projectEquipment.add, { projectId: ids.project, item: "Sony FX9" });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, item: "Sony FX9" });
  await t.run(async (ctx) => await ctx.db.patch(extra.other, { archived: true }));

  expect(
    await asA.query(api.projectEquipment.clashesForProject, { projectId: ids.project }),
  ).toEqual([]);
});

test("a production with no shoot dates cannot clash with anything", async () => {
  const { t, ids, asA, extra } = await setupClash();
  await own(t, extra.orgId, "Sony FX9", 1);
  await shootOn(t, extra.orgId, extra.other, "2026-09-01");
  await asA.mutation(api.projectEquipment.add, { projectId: ids.project, item: "Sony FX9" });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, item: "Sony FX9" });

  expect(
    await asA.query(api.projectEquipment.clashesForProject, { projectId: ids.project }),
  ).toEqual([]);
});

test("a clash names every line on this production asking for the thing", async () => {
  const { t, ids, asA, extra } = await setupClash();
  await own(t, extra.orgId, "Sony FX9", 1);
  await shootOn(t, extra.orgId, ids.project, "2026-09-01");
  await shootOn(t, extra.orgId, extra.other, "2026-09-01");
  const a = await asA.mutation(api.projectEquipment.add, {
    projectId: ids.project,
    item: "Sony FX9",
  });
  const b = await asA.mutation(api.projectEquipment.add, {
    projectId: ids.project,
    item: "Sony FX9",
  });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, item: "Sony FX9" });

  const clashes = await asA.query(api.projectEquipment.clashesForProject, {
    projectId: ids.project,
  });
  expect(clashes[0].rowIds.sort()).toEqual([a, b].sort());
});

test("a job on several dates clashes with one sharing only its last day", async () => {
  const { t, ids, asA, extra } = await setupClash();
  await own(t, extra.orgId, "Sony FX9", 1);
  await shootOn(t, extra.orgId, ids.project, "2026-10-20");
  await shootOn(t, extra.orgId, ids.project, "2026-10-21");
  await shootOn(t, extra.orgId, extra.other, "2026-10-21");
  await asA.mutation(api.projectEquipment.add, { projectId: ids.project, item: "Sony FX9" });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, item: "Sony FX9" });

  // Seen from the two-day job, and named by the day it actually bites.
  const here = await asA.query(api.projectEquipment.clashesForProject, {
    projectId: ids.project,
  });
  expect(here).toHaveLength(1);
  expect(here[0].dates).toEqual(["2026-10-21"]);
  expect(here[0].others[0]).toMatchObject({ projectName: "Music video", dates: ["2026-10-21"] });

  // And from the one-day job looking the other way.
  const there = await asA.query(api.projectEquipment.clashesForProject, {
    projectId: extra.other,
  });
  expect(there).toHaveLength(1);
  expect(there[0].others[0]).toMatchObject({ projectName: "Brand film", dates: ["2026-10-21"] });
});

test("two jobs overlapping on more than one day name every day they share", async () => {
  const { t, ids, asA, extra } = await setupClash();
  await own(t, extra.orgId, "Sony FX9", 1);
  for (const date of ["2026-10-19", "2026-10-20", "2026-10-21"]) {
    await shootOn(t, extra.orgId, ids.project, date);
  }
  for (const date of ["2026-10-20", "2026-10-21", "2026-10-22"]) {
    await shootOn(t, extra.orgId, extra.other, date);
  }
  await asA.mutation(api.projectEquipment.add, { projectId: ids.project, item: "Sony FX9" });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, item: "Sony FX9" });

  const clashes = await asA.query(api.projectEquipment.clashesForProject, {
    projectId: ids.project,
  });
  expect(clashes[0].dates).toEqual(["2026-10-20", "2026-10-21"]);
});

test("a several-day job is counted a day at a time, not across its whole run", async () => {
  // Two tripods. Monday's shoot takes the spare, Wednesday's shoot takes the
  // spare, and the job running all week has the other one throughout. Nobody
  // goes without on any day — adding up everyone who overlaps the week
  // anywhere made three wanted of two.
  const { t, ids, asA, extra } = await setupClash();
  await own(t, extra.orgId, "Tripod", 2);
  const third = await t.run(async (ctx) =>
    ctx.db.insert("projects", { orgId: extra.orgId, name: "Doc", status: "confirmed" }),
  );
  for (const date of ["2026-10-19", "2026-10-20", "2026-10-21"]) {
    await shootOn(t, extra.orgId, ids.project, date);
  }
  await shootOn(t, extra.orgId, extra.other, "2026-10-19");
  await shootOn(t, extra.orgId, third, "2026-10-21");
  for (const projectId of [ids.project, extra.other, third]) {
    await asA.mutation(api.projectEquipment.add, { projectId, item: "Tripod" });
  }

  expect(
    await asA.query(api.projectEquipment.clashesForProject, { projectId: ids.project }),
  ).toEqual([]);

  // Put the third shoot on the Monday as well and that day does not go round.
  await shootOn(t, extra.orgId, third, "2026-10-19");
  const clashes = await asA.query(api.projectEquipment.clashesForProject, {
    projectId: ids.project,
  });
  expect(clashes).toHaveLength(1);
  expect(clashes[0].dates).toEqual(["2026-10-19"]);
  expect(clashes[0].others).toHaveLength(2);
});

test("the same body on two overlapping jobs is a clash however many are owned", async () => {
  const { t, ids, asA, extra } = await setupClash();
  const [bodyA] = await t.run(async (ctx) => {
    const a = await ctx.db.insert("equipment", { orgId: extra.orgId, item: "Sony FX9", serialNumber: "A" });
    await ctx.db.insert("equipment", { orgId: extra.orgId, item: "Sony FX9", serialNumber: "B" });
    return [a];
  });
  await shootOn(t, extra.orgId, ids.project, "2026-10-20");
  await shootOn(t, extra.orgId, ids.project, "2026-10-21");
  await shootOn(t, extra.orgId, extra.other, "2026-10-21");
  await asA.mutation(api.projectEquipment.add, { projectId: ids.project, equipmentId: bodyA });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, equipmentId: bodyA });

  const clashes = await asA.query(api.projectEquipment.clashesForProject, {
    projectId: ids.project,
  });
  expect(clashes).toHaveLength(1);
  expect(clashes[0]).toMatchObject({ sameUnit: true, stock: 2, dates: ["2026-10-21"] });
});

test("the picker is told what is already out on these dates before anything is added", async () => {
  const { t, ids, asA, extra } = await setupClash();
  const [bodyA, bodyB, gimbal] = await t.run(async (ctx) => [
    await ctx.db.insert("equipment", { orgId: extra.orgId, item: "Sony FX9", serialNumber: "A" }),
    await ctx.db.insert("equipment", { orgId: extra.orgId, item: "Sony FX9", serialNumber: "B" }),
    await ctx.db.insert("equipment", { orgId: extra.orgId, item: "DJI Ronin RS2" }),
  ]);
  await shootOn(t, extra.orgId, ids.project, "2026-10-20");
  await shootOn(t, extra.orgId, ids.project, "2026-10-21");
  await shootOn(t, extra.orgId, extra.other, "2026-10-21");
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, equipmentId: bodyA });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, equipmentId: gimbal });

  // Nothing is on this production yet, so nothing clashes — and it still
  // knows which body the other shoot has, and that the one gimbal is gone.
  expect(
    await asA.query(api.projectEquipment.clashesForProject, { projectId: ids.project }),
  ).toEqual([]);
  const booked = await asA.query(api.projectEquipment.bookedElsewhereForProject, {
    projectId: ids.project,
  });
  expect(booked).toContainEqual({
    equipmentId: bodyA,
    key: "sony fx9",
    projectNames: ["Music video"],
    dates: ["2026-10-21"],
  });
  expect(booked.find((b) => b.equipmentId === bodyB)).toBeUndefined();
  // One FX9 is still spare, so the thing itself is not out; the gimbal is.
  expect(booked.filter((b) => !b.equipmentId).map((b) => b.key)).toEqual(["dji ronin rs2"]);
});

test("nothing is reported as out for a production with no dates, or by an archived one", async () => {
  const { t, ids, asA, extra } = await setupClash();
  const body = await t.run(async (ctx) =>
    ctx.db.insert("equipment", { orgId: extra.orgId, item: "Sony FX9" }),
  );
  await shootOn(t, extra.orgId, extra.other, "2026-10-21");
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, equipmentId: body });

  expect(
    await asA.query(api.projectEquipment.bookedElsewhereForProject, { projectId: ids.project }),
  ).toEqual([]);

  await shootOn(t, extra.orgId, ids.project, "2026-10-21");
  expect(
    await asA.query(api.projectEquipment.bookedElsewhereForProject, { projectId: ids.project }),
  ).toHaveLength(2);

  await t.run(async (ctx) => await ctx.db.patch(extra.other, { archived: true }));
  expect(
    await asA.query(api.projectEquipment.bookedElsewhereForProject, { projectId: ids.project }),
  ).toEqual([]);
});

test("removeMany clears several lines and ignores another org's", async () => {
  const { t, ids, asA } = await setup();
  const a = await asA.mutation(api.projectEquipment.add, {
    projectId: ids.project,
    item: "Sony FX9",
  });
  const b = await asA.mutation(api.projectEquipment.add, {
    projectId: ids.project,
    item: "Tripod",
  });
  const theirs = await t.run(async (ctx) => {
    const orgB = await ctx.db.insert("organisations", { name: "Org B", clerkOrgId: "org_b" });
    const proj = await ctx.db.insert("projects", {
      orgId: orgB,
      name: "Theirs",
      status: "confirmed",
    });
    return await ctx.db.insert("projectEquipment", {
      orgId: orgB,
      projectId: proj,
      item: "Their FX9",
      status: "needed",
    });
  });

  const result = await asA.mutation(api.projectEquipment.removeMany, { ids: [a, b, theirs] });

  expect(result.removed).toBe(2);
  expect(
    await asA.query(api.projectEquipment.listForProject, { projectId: ids.project }),
  ).toEqual([]);
  const survivor = await t.run(async (ctx) => await ctx.db.get(theirs));
  expect(survivor).not.toBeNull();
});

test("a line can carry a cost, and a negative one is refused", async () => {
  const { ids, asA } = await setup();

  const id = await asA.mutation(api.projectEquipment.add, {
    projectId: ids.project,
    item: "1.2k HMI",
    cost: 180,
  });
  let rows = await asA.query(api.projectEquipment.listForProject, { projectId: ids.project });
  expect(rows[0].cost).toBe(180);

  await asA.mutation(api.projectEquipment.update, { id, cost: 210.5 });
  rows = await asA.query(api.projectEquipment.listForProject, { projectId: ids.project });
  expect(rows[0].cost).toBe(210.5);

  // Clearing it is a real action, not the same as sending nothing.
  await asA.mutation(api.projectEquipment.update, { id, cost: null });
  rows = await asA.query(api.projectEquipment.listForProject, { projectId: ids.project });
  expect(rows[0].cost).toBeUndefined();

  await expect(asA.mutation(api.projectEquipment.update, { id, cost: -5 })).rejects.toThrow(
    /zero or more/,
  );
});

test("the same package on two shoots the same day clashes on every item", async () => {
  // The case that showed this up: one package applied to both jobs. Every
  // line points at a specific piece of kit, so both productions are holding
  // the same objects — even where several like them are spare.
  const { t, ids, asA, extra } = await setupClash();
  const kit = await t.run(async (ctx) => {
    const ids: Id<"equipment">[] = [];
    for (const item of ["Sony FX9", "Tripod", "Follow focus"]) {
      // Two of each, so nothing is short by count alone.
      ids.push(await ctx.db.insert("equipment", { orgId: extra.orgId, item }));
      await ctx.db.insert("equipment", { orgId: extra.orgId, item });
    }
    return ids;
  });
  await shootOn(t, extra.orgId, ids.project, "2026-09-01");
  await shootOn(t, extra.orgId, extra.other, "2026-09-01");

  const pkgId = await asA.mutation(api.equipmentPackages.create, { name: "A-cam" });
  for (const equipmentId of kit) {
    await asA.mutation(api.equipmentPackages.addItem, { packageId: pkgId, equipmentId });
  }
  await asA.mutation(api.equipmentPackages.applyToProject, {
    packageId: pkgId,
    projectId: ids.project,
  });
  await asA.mutation(api.equipmentPackages.applyToProject, {
    packageId: pkgId,
    projectId: extra.other,
  });

  const clashes = await asA.query(api.projectEquipment.clashesForProject, {
    projectId: ids.project,
  });

  // Every item in the package, not just the ones that happen to run short.
  expect(clashes).toHaveLength(3);
  expect(clashes.every((c) => c.sameUnit)).toBe(true);
  expect(clashes.map((c) => c.item).sort()).toEqual(["Follow focus", "Sony FX9", "Tripod"]);
});

test("two productions taking different units of the same model is fine", async () => {
  const { t, ids, asA, extra } = await setupClash();
  const units = await t.run(async (ctx) => [
    await ctx.db.insert("equipment", { orgId: extra.orgId, item: "Tripod" }),
    await ctx.db.insert("equipment", { orgId: extra.orgId, item: "Tripod" }),
  ]);
  await shootOn(t, extra.orgId, ids.project, "2026-09-01");
  await shootOn(t, extra.orgId, extra.other, "2026-09-01");
  await asA.mutation(api.projectEquipment.add, {
    projectId: ids.project,
    equipmentId: units[0],
  });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, equipmentId: units[1] });

  // Different objects, enough to go round: not a clash.
  expect(
    await asA.query(api.projectEquipment.clashesForProject, { projectId: ids.project }),
  ).toEqual([]);
});

test("the same unit clashes even when others like it are spare", async () => {
  const { t, ids, asA, extra } = await setupClash();
  const unit = await t.run(async (ctx) => {
    const first = await ctx.db.insert("equipment", { orgId: extra.orgId, item: "Tripod" });
    for (let i = 0; i < 4; i++) {
      await ctx.db.insert("equipment", { orgId: extra.orgId, item: "Tripod" });
    }
    return first;
  });
  await shootOn(t, extra.orgId, ids.project, "2026-09-01");
  await shootOn(t, extra.orgId, extra.other, "2026-09-01");
  await asA.mutation(api.projectEquipment.add, { projectId: ids.project, equipmentId: unit });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, equipmentId: unit });

  const clashes = await asA.query(api.projectEquipment.clashesForProject, {
    projectId: ids.project,
  });
  expect(clashes).toHaveLength(1);
  expect(clashes[0].sameUnit).toBe(true);
  // Five owned, two wanted: the count alone says nothing is wrong.
  expect(clashes[0].stock).toBe(5);
});

test("a job shooting on days with a gap is clear of one that falls in the gap, and clashes on a day it does share", async () => {
  const { t, ids, asA, extra } = await setupClash();
  await own(t, extra.orgId, "Sony FX9", 1);
  // Monday and Friday, nothing between.
  await shootOn(t, extra.orgId, ids.project, "2026-10-19");
  await shootOn(t, extra.orgId, ids.project, "2026-10-23");
  // The other job sits in the gap only.
  await shootOn(t, extra.orgId, extra.other, "2026-10-21");
  await asA.mutation(api.projectEquipment.add, { projectId: ids.project, item: "Sony FX9" });
  await asA.mutation(api.projectEquipment.add, { projectId: extra.other, item: "Sony FX9" });

  expect(
    await asA.query(api.projectEquipment.clashesForProject, { projectId: ids.project }),
  ).toEqual([]);
  expect(
    await asA.query(api.projectEquipment.bookedElsewhereForProject, { projectId: ids.project }),
  ).toEqual([]);

  // Move it onto the Friday, the later of the two separate days.
  await shootOn(t, extra.orgId, extra.other, "2026-10-23");
  const clashes = await asA.query(api.projectEquipment.clashesForProject, {
    projectId: ids.project,
  });
  expect(clashes).toHaveLength(1);
  expect(clashes[0].dates).toEqual(["2026-10-23"]);
});
