/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  const { orgA, orgB } = await t.run(async (ctx) => ({
    orgA: await ctx.db.insert("organisations", { name: "Klaxon", clerkOrgId: "org_a" }),
    orgB: await ctx.db.insert("organisations", { name: "Other", clerkOrgId: "org_b" }),
  }));
  const projectA = await t.run((ctx) =>
    ctx.db.insert("projects", { orgId: orgA, name: "Shoot A", status: "brief" })
  );
  const projectB = await t.run((ctx) =>
    ctx.db.insert("projects", { orgId: orgB, name: "Shoot B", status: "brief" })
  );
  return {
    t,
    projectA,
    projectB,
    asA: t.withIdentity({ subject: "user_a", org_id: "org_a" }),
    asB: t.withIdentity({ subject: "user_b", org_id: "org_b" }),
  };
}

test("adds a task with an assignee, a production and a due date", async () => {
  const { asA, projectA } = await setup();
  await asA.mutation(api.todos.create, {
    title: "  Book the van ",
    assigneeId: "user_a",
    projectId: projectA,
    dueDate: "2026-11-03",
  });
  const list = await asA.query(api.todos.list, {});
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({
    title: "Book the van",
    assigneeId: "user_a",
    projectId: projectA,
    projectName: "Shoot A",
    dueDate: "2026-11-03",
    done: false,
  });
});

test("assignee, production and date are all optional", async () => {
  const { asA } = await setup();
  await asA.mutation(api.todos.create, { title: "Tidy the kit room" });
  const [todo] = await asA.query(api.todos.list, {});
  expect(todo.assigneeId).toBeNull();
  expect(todo.projectId).toBeNull();
  expect(todo.dueDate).toBeNull();
});

test("rejects an empty title and a malformed date", async () => {
  const { asA } = await setup();
  await expect(asA.mutation(api.todos.create, { title: "   " })).rejects.toThrow("some words");
  await expect(
    asA.mutation(api.todos.create, { title: "x", dueDate: "next week" })
  ).rejects.toThrow("Due date");
});

test("ticking a task off and back on", async () => {
  const { asA } = await setup();
  const id = await asA.mutation(api.todos.create, { title: "Send invoice" });
  await asA.mutation(api.todos.setDone, { id, done: true });
  let [todo] = await asA.query(api.todos.list, {});
  expect(todo.done).toBe(true);
  expect(todo.doneAt).not.toBeNull();
  await asA.mutation(api.todos.setDone, { id, done: false });
  [todo] = await asA.query(api.todos.list, {});
  expect(todo.done).toBe(false);
  expect(todo.doneAt).toBeNull();
});

test("update changes and clears fields", async () => {
  const { asA, projectA } = await setup();
  const id = await asA.mutation(api.todos.create, {
    title: "Chase",
    assigneeId: "user_a",
    projectId: projectA,
    dueDate: "2026-11-03",
  });
  await asA.mutation(api.todos.update, {
    id,
    title: "Chase the client",
    assigneeId: null,
    projectId: null,
    dueDate: null,
  });
  const [todo] = await asA.query(api.todos.list, {});
  expect(todo).toMatchObject({
    title: "Chase the client",
    assigneeId: null,
    projectId: null,
    dueDate: null,
  });
});

test("list can be narrowed to one production", async () => {
  const { asA, projectA } = await setup();
  await asA.mutation(api.todos.create, { title: "On the job", projectId: projectA });
  await asA.mutation(api.todos.create, { title: "General" });
  const onJob = await asA.query(api.todos.list, { projectId: projectA });
  expect(onJob.map((x) => x.title)).toEqual(["On the job"]);
});

test("remove deletes a task", async () => {
  const { asA } = await setup();
  const id = await asA.mutation(api.todos.create, { title: "Gone soon" });
  await asA.mutation(api.todos.remove, { id });
  expect(await asA.query(api.todos.list, {})).toHaveLength(0);
});

test("tasks never cross organisations", async () => {
  const { asA, asB, projectA, projectB } = await setup();
  const id = await asA.mutation(api.todos.create, { title: "Ours" });
  expect(await asB.query(api.todos.list, {})).toHaveLength(0);
  await expect(asB.mutation(api.todos.setDone, { id, done: true })).rejects.toThrow("not found");
  await expect(asB.mutation(api.todos.remove, { id })).rejects.toThrow("not found");
  await expect(
    asB.mutation(api.todos.update, { id, title: "Hijacked" })
  ).rejects.toThrow("not found");
  // Cannot attach to, or read, another organisation's production.
  await expect(
    asA.mutation(api.todos.create, { title: "x", projectId: projectB })
  ).rejects.toThrow("not found");
  await expect(asB.query(api.todos.list, { projectId: projectA })).rejects.toThrow("not found");
});

test("requires an authenticated organisation", async () => {
  const { t } = await setup();
  await expect(t.query(api.todos.list, {})).rejects.toThrow("Not authenticated");
});
