"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import { Id } from "../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatPence } from "@/lib/money";
import { quoteHref } from "@/lib/routes";

/**
 * Keeps a copy of this quote as a template, with a name and a description to
 * pick it by. The quote itself is left where it is.
 */
export function SaveAsTemplateButton({
  quoteId,
  suggestedName,
}: {
  quoteId: Id<"quotes">;
  suggestedName: string;
}) {
  const save = useMutation(api.quotes.saveAsTemplate);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(suggestedName);
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    setSaving(true);
    try {
      await save({ id: quoteId, name, description: description.trim() || undefined });
      toast.success("Saved as a template. Choose it when you start a new quote.");
      setOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the template.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        title="Keeps a copy of this quote's lines and margins to start other quotes from."
        onClick={() => setOpen(true)}
      >
        Save as template
      </Button>
      {open && (
        <Dialog open onOpenChange={(next) => (!next ? setOpen(false) : undefined)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Save as a template</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div className="space-y-2">
                <Label htmlFor="template-name">Name</Label>
                <Input
                  id="template-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="GS package"
                  autoFocus
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="template-description">Description</Label>
                <Textarea
                  id="template-description"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="What it covers and when to use it"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                The lines, quantities and margins are copied. The client and production are not.
              </p>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setOpen(false)} disabled={saving}>
                Cancel
              </Button>
              <Button onClick={() => void handleSave()} disabled={saving || name.trim() === ""}>
                {saving ? "Saving…" : "Save template"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

/** The templates, to open, rename, describe or delete. */
export function TemplatesDialog({ onClose }: { onClose: () => void }) {
  const templates = useQuery(api.quotes.listTemplates, {});
  const update = useMutation(api.quotes.updateTemplate);
  const remove = useMutation(api.quotes.remove);
  const [editing, setEditing] = useState<Id<"quotes"> | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [confirming, setConfirming] = useState<Id<"quotes"> | null>(null);

  async function run(work: Promise<unknown>, failure: string, done?: () => void) {
    try {
      await work;
      done?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : failure);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Quote templates</DialogTitle>
        </DialogHeader>
        <div className="py-2">
          {templates === undefined ? (
            <div className="space-y-2">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : templates.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No templates yet. Open a quote and choose Save as template, and it will be offered
              when you start a new quote.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {templates.map((template) => (
                <li key={template._id} className="space-y-2 px-3 py-3">
                  {editing === template._id ? (
                    <div className="space-y-2">
                      <Input
                        aria-label="Template name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                      <Textarea
                        aria-label="Template description"
                        rows={2}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="What it covers and when to use it"
                      />
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          disabled={name.trim() === ""}
                          onClick={() =>
                            void run(
                              update({ id: template._id, name, description }),
                              "Could not save it.",
                              () => setEditing(null)
                            )
                          }
                        >
                          Save
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-medium">{template.name}</p>
                          <p className="text-sm text-muted-foreground">
                            {template.description ?? "No description yet."}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {template.pricedLineCount} priced line
                            {template.pricedLineCount === 1 ? "" : "s"} ·{" "}
                            {formatPence(template.netTotal)} exc VAT
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          render={<Link href={quoteHref(template)} />}
                          onClick={onClose}
                        >
                          Edit lines
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditing(template._id);
                            setName(template.name);
                            setDescription(template.description ?? "");
                          }}
                        >
                          Rename or describe
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className={confirming === template._id ? "text-destructive" : undefined}
                          onBlur={() => setConfirming(null)}
                          onClick={() => {
                            if (confirming !== template._id) {
                              setConfirming(template._id);
                              return;
                            }
                            setConfirming(null);
                            void run(remove({ id: template._id }), "Could not delete it.");
                          }}
                        >
                          {confirming === template._id ? "Sure?" : "Delete"}
                        </Button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Shown on a template's own page, so it is not mistaken for a live quote. */
export function TemplateBanner({ name }: { name: string }) {
  const router = useRouter();
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-4 py-2 text-sm">
      <span>
        Template: {name}. It is not a live quote and is not counted in any total. Start a new
        quote from it on the Quotes tab.
      </span>
      <Button variant="secondary" size="xs" onClick={() => router.push("/quotes")}>
        Back to quotes
      </Button>
    </div>
  );
}
