import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { QueryCtx } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { requireOrg } from "./lib/auth";

/**
 * The team's shared to-do list.
 *
 * Anyone on the account can add, tick off, change or remove a task. The
 * assignee is a Clerk user id; Convex has no list of members to check it
 * against, so it is stored as given and the app only offers real members.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function cleanTitle(title: string): string {
  const t = title.trim();
  if (t.length === 0) throw new Error("A task needs some words");
  if (t.length > 300) throw new Error("Keep the task under 300 characters");
  return t;
}

function cleanDate(date: string | null | undefined): string | undefined {
  if (date === null || date === undefined || date === "") return undefined;
  if (!DATE.test(date)) throw new Error("Due date must be a date");
  return date;
}

async function requireProject(
  ctx: QueryCtx,
  orgId: Id<"organisations">,
  projectId: Id<"projects">
) {
  const project = await ctx.db.get(projectId);
  if (!project || project.orgId !== orgId) throw new Error("Production not found");
  return project;
}

async function requireTodo(ctx: QueryCtx, orgId: Id<"organisations">, id: Id<"todos">) {
  const todo = await ctx.db.get(id);
  if (!todo || todo.orgId !== orgId) throw new Error("Task not found");
  return todo;
}

/**
 * Tasks for the account, newest first, or for one production when `projectId`
 * is given. Each carries its production's name and job number for linking.
 */
export const list = query({
  args: { projectId: v.optional(v.id("projects")) },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    const projectId = args.projectId;
    let rows: Doc<"todos">[];
    if (projectId) {
      await requireProject(ctx, org._id, projectId);
      rows = await ctx.db
        .query("todos")
        .withIndex("by_org_project", (q) => q.eq("orgId", org._id).eq("projectId", projectId))
        .order("desc")
        .take(300);
    } else {
      rows = await ctx.db
        .query("todos")
        .withIndex("by_org", (q) => q.eq("orgId", org._id))
        .order("desc")
        .take(500);
    }
    const projects = new Map<Id<"projects">, Doc<"projects"> | null>();
    for (const row of rows) {
      if (row.projectId && !projects.has(row.projectId)) {
        const p = await ctx.db.get(row.projectId);
        projects.set(row.projectId, p && p.orgId === org._id ? p : null);
      }
    }
    return rows.map((row) => {
      const p = row.projectId ? projects.get(row.projectId) : null;
      return {
        _id: row._id,
        title: row.title,
        assigneeId: row.assigneeId ?? null,
        projectId: row.projectId ?? null,
        projectName: p?.name ?? null,
        projectJobNumber: p?.jobNumber ?? null,
        dueDate: row.dueDate ?? null,
        done: row.done,
        doneAt: row.doneAt ?? null,
        createdBy: row.createdBy,
      };
    });
  },
});

export const create = mutation({
  args: {
    title: v.string(),
    assigneeId: v.optional(v.string()),
    projectId: v.optional(v.id("projects")),
    dueDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { identity, org } = await requireOrg(ctx);
    if (args.projectId) await requireProject(ctx, org._id, args.projectId);
    return await ctx.db.insert("todos", {
      orgId: org._id,
      title: cleanTitle(args.title),
      assigneeId: args.assigneeId || undefined,
      projectId: args.projectId,
      dueDate: cleanDate(args.dueDate),
      done: false,
      createdBy: identity.subject,
    });
  },
});

/** Changes a task. `null` clears the assignee, production or due date. */
export const update = mutation({
  args: {
    id: v.id("todos"),
    title: v.optional(v.string()),
    assigneeId: v.optional(v.union(v.string(), v.null())),
    projectId: v.optional(v.union(v.id("projects"), v.null())),
    dueDate: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    await requireTodo(ctx, org._id, args.id);
    const patch: Partial<Doc<"todos">> = {};
    if (args.title !== undefined) patch.title = cleanTitle(args.title);
    if (args.assigneeId !== undefined) patch.assigneeId = args.assigneeId || undefined;
    if (args.projectId !== undefined) {
      if (args.projectId !== null) await requireProject(ctx, org._id, args.projectId);
      patch.projectId = args.projectId ?? undefined;
    }
    if (args.dueDate !== undefined) patch.dueDate = cleanDate(args.dueDate);
    await ctx.db.patch(args.id, patch);
    return null;
  },
});

export const setDone = mutation({
  args: { id: v.id("todos"), done: v.boolean() },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    await requireTodo(ctx, org._id, args.id);
    await ctx.db.patch(args.id, {
      done: args.done,
      doneAt: args.done ? Date.now() : undefined,
    });
    return null;
  },
});

export const remove = mutation({
  args: { id: v.id("todos") },
  handler: async (ctx, args) => {
    const { org } = await requireOrg(ctx);
    await requireTodo(ctx, org._id, args.id);
    await ctx.db.delete(args.id);
    return null;
  },
});
