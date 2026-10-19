"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import { Id } from "../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { projectHref } from "@/lib/routes";

/**
 * Starts a production from a quote that is not on one yet. The same step as
 * "Create project" on the quote itself, reachable from the Projects page.
 */
export function FromQuoteDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const quotes = useQuery(api.quotes.list, {});
  const createFromQuote = useMutation(api.projects.createFromQuote);
  const [busyId, setBusyId] = useState<Id<"quotes"> | null>(null);

  const open = (quotes ?? []).filter((q) => q.projectId === null);

  async function start(quoteId: Id<"quotes">) {
    setBusyId(quoteId);
    try {
      const projectId = await createFromQuote({ quoteId });
      toast.success("Project created.");
      onClose();
      router.push(projectHref(projectId));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create the project.");
      setBusyId(null);
    }
  }

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>New project from a quote</DialogTitle>
          <DialogDescription>
            Pick a quote that is not on a production yet. The name, client and deliverables come
            across.
          </DialogDescription>
        </DialogHeader>
        {quotes === undefined ? (
          <div className="space-y-2">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : open.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Every quote is already on a production.
          </p>
        ) : (
          <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-md border border-border">
            {open.map((q) => (
              <li key={q._id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{q.title ?? q.number}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {q.number}
                    {q.clientName ? ` · ${q.clientName}` : ""}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busyId !== null}
                  onClick={() => void start(q._id)}
                >
                  {busyId === q._id ? "Creating…" : "Create project"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
