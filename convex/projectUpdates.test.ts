/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await ctx.db.insert("organisations", { name: "Org A", clerkOrgId: "org_a" });
    await ctx.db.insert("organisations", { name: "Org B", clerkOrgId: "org_b" });
  });
  return {
    t,
    asA: t.withIdentity({ subject: "user_a", org_id: "org_a", name: "Alex Clerk" }),
    asB: t.withIdentity({ subject: "user_b", org_id: "org_b" }),
  };
}

test("updates are listed newest first, with who wrote them", async () => {
  const { asA } = await setup();
  const projectId = await asA.mutation(api.projects.create, { name: "Film" });
  await asA.mutation(api.projectUpdates.add, { projectId, body: "  Shoot moved to Thursday  " });
  await asA.mutation(api.projectUpdates.add, { projectId, body: "Client wants a 30 second cut" });

  const list = await asA.query(api.projectUpdates.list, { projectId });
  expect(list.map((u) => u.body)).toEqual([
    "Client wants a 30 second cut",
    "Shoot moved to Thursday",
  ]);
  expect(list[0].authorName).toBe("Alex Clerk");
});

test("the name set in UnitDeck wins over the sign-in name", async () => {
  const { t, asA } = await setup();
  await t.run(async (ctx) => {
    const org = (await ctx.db.query("organisations").first())!;
    await ctx.db.insert("memberProfiles", {
      orgId: org._id,
      userId: "user_a",
      firstName: "Alexandra",
      lastName: "Reid",
    });
  });
  const projectId = await asA.mutation(api.projects.create, { name: "Film" });
  await asA.mutation(api.projectUpdates.add, { projectId, body: "Call time 7am" });
  const [first] = await asA.query(api.projectUpdates.list, { projectId });
  expect(first.authorName).toBe("Alexandra Reid");
});

test("a blank update is refused", async () => {
  const { asA } = await setup();
  const projectId = await asA.mutation(api.projects.create, { name: "Film" });
  await expect(asA.mutation(api.projectUpdates.add, { projectId, body: "   " })).rejects.toThrow();
});

test("another organisation cannot read, add to or remove a production's updates", async () => {
  const { asA, asB } = await setup();
  const projectId = await asA.mutation(api.projects.create, { name: "Film" });
  const id = await asA.mutation(api.projectUpdates.add, { projectId, body: "Private" });

  expect(await asB.query(api.projectUpdates.list, { projectId })).toEqual([]);
  await expect(asB.mutation(api.projectUpdates.add, { projectId, body: "Hi" })).rejects.toThrow();
  await expect(asB.mutation(api.projectUpdates.remove, { id })).rejects.toThrow();

  await asA.mutation(api.projectUpdates.remove, { id });
  expect(await asA.query(api.projectUpdates.list, { projectId })).toEqual([]);
});

test("changing the brief stamps who and when; saving the same text does not", async () => {
  const { asA } = await setup();
  const id = await asA.mutation(api.projects.create, { name: "Film" });

  await asA.mutation(api.projects.update, { id, briefSummary: "Two day interview shoot" });
  const [edited] = await asA.query(api.projects.list, {});
  expect(edited.briefUpdatedBy).toBe("Alex Clerk");
  const stamp = edited.briefUpdatedAt!;
  expect(stamp).toBeGreaterThan(0);

  await asA.mutation(api.projects.update, { id, briefSummary: "Two day interview shoot" });
  const [again] = await asA.query(api.projects.list, {});
  expect(again.briefUpdatedAt).toBe(stamp);
});

test("deleting a production takes its updates with it", async () => {
  const { t, asA } = await setup();
  const projectId = await asA.mutation(api.projects.create, { name: "Film" });
  await asA.mutation(api.projectUpdates.add, { projectId, body: "Note" });
  await asA.mutation(api.projects.setArchived, { id: projectId, archived: true });
  await asA.mutation(api.projects.remove, { id: projectId });

  const left = await t.run((ctx) => ctx.db.query("projectUpdates").collect());
  expect(left).toEqual([]);
});
