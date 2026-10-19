"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import { useOrganization, useUser } from "@clerk/nextjs";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { displayName } from "../../../convex/lib/personName";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { formatShootDate } from "@/lib/format-date";
import { projectHref } from "@/lib/routes";
import { cn } from "@/lib/utils";

const selectClass =
  "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30";

/** Today as YYYY-MM-DD in the browser's own timezone, to spot overdue tasks. */
function todayIso(): string {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

/**
 * The team's shared to-do list.
 *
 * On the dashboard it shows everything, with a Mine / Everyone switch. On a
 * production page, pass `projectId` and it shows only that job's tasks, and new
 * ones are added to it.
 */
export function TodoList({ projectId }: { projectId?: Id<"projects"> }) {
  const { user } = useUser();
  const { memberships } = useOrganization({ memberships: { infinite: true } });
  const members = memberships?.data ?? [];
  const profiles = useQuery(api.memberProfiles.listForOrg, {});
  const todos = useQuery(api.todos.list, projectId ? { projectId } : {});
  const projects = useQuery(api.projects.list, projectId ? "skip" : {});
  const create = useMutation(api.todos.create);
  const setDone = useMutation(api.todos.setDone);
  const remove = useMutation(api.todos.remove);

  const [filter, setFilter] = useState<"everyone" | "mine">("everyone");
  const [showDone, setShowDone] = useState(false);
  const [title, setTitle] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [pickedProject, setPickedProject] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [adding, setAdding] = useState(false);

  const nameOf = (userId: string) => {
    const member = members.find((m) => m.publicUserData?.userId === userId);
    if (!member) return "Someone who has since left";
    return displayName({
      chosen: profiles?.find((p) => p.userId === userId),
      fromAuth: member.publicUserData,
      email: member.publicUserData?.identifier,
    });
  };

  async function add() {
    if (title.trim() === "") return;
    setAdding(true);
    try {
      const forProject = projectId ?? (pickedProject ? (pickedProject as Id<"projects">) : undefined);
      await create({
        title,
        assigneeId: assigneeId || undefined,
        projectId: forProject,
        dueDate: dueDate || undefined,
      });
      setTitle("");
      setDueDate("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add the task.");
    } finally {
      setAdding(false);
    }
  }

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That did not work.");
    }
  }

  if (todos === undefined) return <Skeleton className="h-24 w-full" />;

  const mine = user?.id;
  const shown = todos.filter((t) => filter === "everyone" || t.assigneeId === mine);
  const open = shown
    .filter((t) => !t.done)
    // Dated tasks first, soonest first; the rest keep their newest-first order.
    .sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));
  const done = shown.filter((t) => t.done);
  const today = todayIso();

  return (
    <div className="space-y-3">
      {!projectId && (
        <div className="flex gap-1" role="group" aria-label="Which tasks to show">
          <Button
            size="sm"
            variant={filter === "everyone" ? "secondary" : "ghost"}
            aria-pressed={filter === "everyone"}
            onClick={() => setFilter("everyone")}
          >
            Everyone
          </Button>
          <Button
            size="sm"
            variant={filter === "mine" ? "secondary" : "ghost"}
            aria-pressed={filter === "mine"}
            onClick={() => setFilter("mine")}
          >
            Mine
          </Button>
        </div>
      )}

      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <div className="flex gap-2">
          <Input
            aria-label="New task"
            placeholder="Add a task…"
            value={title}
            maxLength={300}
            onChange={(e) => setTitle(e.target.value)}
          />
          <Button type="submit" disabled={adding || title.trim() === ""}>
            Add
          </Button>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <select
            aria-label="Give it to"
            className={selectClass}
            value={assigneeId}
            onChange={(e) => setAssigneeId(e.target.value)}
          >
            <option value="">Anyone</option>
            {members.map((m) => {
              const id = m.publicUserData?.userId;
              if (!id) return null;
              return (
                <option key={id} value={id}>
                  {id === mine ? `${nameOf(id)} (you)` : nameOf(id)}
                </option>
              );
            })}
          </select>
          {!projectId && (
            <select
              aria-label="Production"
              className={selectClass}
              value={pickedProject}
              onChange={(e) => setPickedProject(e.target.value)}
            >
              <option value="">No production</option>
              {(projects ?? []).map((p) => (
                <option key={p._id} value={p._id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <Input
            type="date"
            aria-label="Due date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
          />
        </div>
      </form>

      {open.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {filter === "mine" ? "Nothing is assigned to you." : "Nothing to do. Add a task above."}
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {open.map((t) => (
            <TodoRow
              key={t._id}
              todo={t}
              overdue={t.dueDate !== null && t.dueDate < today}
              assignee={t.assigneeId ? nameOf(t.assigneeId) : null}
              showProject={!projectId}
              onToggle={() => run(() => setDone({ id: t._id, done: true }))}
              onRemove={() => run(() => remove({ id: t._id }))}
            />
          ))}
        </ul>
      )}

      {done.length > 0 && (
        <div>
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showDone}
            onClick={() => setShowDone((v) => !v)}
          >
            {showDone ? "Hide" : "Show"} done ({done.length})
          </Button>
          {showDone && (
            <ul className="mt-1 divide-y divide-border">
              {done.map((t) => (
                <TodoRow
                  key={t._id}
                  todo={t}
                  overdue={false}
                  assignee={t.assigneeId ? nameOf(t.assigneeId) : null}
                  showProject={!projectId}
                  onToggle={() => run(() => setDone({ id: t._id, done: false }))}
                  onRemove={() => run(() => remove({ id: t._id }))}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

type Todo = NonNullable<ReturnType<typeof useQuery<typeof api.todos.list>>>[number];

function TodoRow({
  todo,
  overdue,
  assignee,
  showProject,
  onToggle,
  onRemove,
}: {
  todo: Todo;
  overdue: boolean;
  assignee: string | null;
  showProject: boolean;
  onToggle: () => void;
  onRemove: () => void;
}) {
  return (
    <li className="flex items-start gap-3 py-2">
      <input
        type="checkbox"
        aria-label={todo.done ? `Mark "${todo.title}" as not done` : `Mark "${todo.title}" as done`}
        className="mt-1 h-4 w-4 shrink-0 rounded border-input"
        checked={todo.done}
        onChange={onToggle}
      />
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm", todo.done && "text-muted-foreground line-through")}>
          {todo.title}
        </p>
        <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          <span>{assignee ?? "Anyone"}</span>
          {showProject && todo.projectId && todo.projectName && (
            <Link
              className="underline underline-offset-2"
              href={projectHref({ _id: todo.projectId, jobNumber: todo.projectJobNumber ?? undefined })}
            >
              {todo.projectName}
            </Link>
          )}
          {todo.dueDate && (
            <span className={cn(overdue && "font-medium text-amber-600 dark:text-amber-400")}>
              {overdue ? "Overdue, " : "Due "}
              {formatShootDate(todo.dueDate)}
            </span>
          )}
        </p>
      </div>
      <Button variant="ghost" size="sm" onClick={onRemove}>
        Remove
      </Button>
    </li>
  );
}
