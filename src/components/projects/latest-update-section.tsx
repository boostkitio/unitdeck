"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import { Id } from "../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";

/** "19 Oct, 14:05" in London time, however the viewer's machine is set. */
export function stampedAt(ms: number): string {
  const when = new Date(ms);
  const date = when.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "Europe/London",
  });
  const time = when.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  });
  return `${date}, ${time}`;
}

/**
 * Things change faster than a brief summary gets rewritten. This is a short
 * log, newest first, where each line says who wrote it and when, so the top
 * of the list is always the latest word on the job.
 */
export function LatestUpdateSection({ projectId }: { projectId: Id<"projects"> }) {
  const updates = useQuery(api.projectUpdates.list, { projectId });
  const add = useMutation(api.projectUpdates.add);
  const remove = useMutation(api.projectUpdates.remove);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);

  async function post() {
    if (text.trim().length === 0) return;
    setSaving(true);
    try {
      await add({ projectId, body: text });
      setText("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add the update.");
    } finally {
      setSaving(false);
    }
  }

  async function take(id: Id<"projectUpdates">) {
    try {
      await remove({ id });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove the update.");
    }
  }

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Latest update</CardTitle>
        <p className="text-sm text-muted-foreground">
          The newest information on the job, dated. The brief summary above may be older.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            placeholder="What has changed? Client moved the shoot to Thursday…"
            aria-label="New update"
          />
          <Button size="sm" onClick={() => void post()} disabled={saving || text.trim().length === 0}>
            {saving ? "Adding…" : "Add update"}
          </Button>
        </div>
        {updates === undefined ? null : updates.length === 0 ? (
          <p className="text-sm text-muted-foreground">No updates yet.</p>
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {updates.map((u, i) => (
              <li key={u._id} className="flex items-start justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className={i === 0 ? "whitespace-pre-wrap text-sm font-medium" : "whitespace-pre-wrap text-sm"}>
                    {u.body}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {u.authorName} · {stampedAt(u._creationTime)}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="xs"
                  className="shrink-0"
                  onClick={() => void take(u._id)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
