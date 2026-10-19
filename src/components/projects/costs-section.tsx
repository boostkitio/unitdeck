"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import { Id } from "../../../convex/_generated/dataModel";
import {
  COST_CSV_HEADERS,
  SUMMARY_CSV_HEADERS,
  costRowsForCsv,
  summaryRowsForCsv,
} from "../../../convex/lib/costTracker";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { CsvExportButton } from "@/components/csv-export-button";
import { formatPence, parsePounds, poundsInput } from "@/lib/money";
import { QUOTE_CATEGORIES, categoryLabel, statusLabel, type QuoteCategory } from "@/lib/quote-labels";
import { quoteHref } from "@/lib/routes";
import { cn } from "@/lib/utils";

type CostsView = FunctionReturnType<typeof api.costs.forProject>;
type CostRow = CostsView["costs"][number];

const NONE = "none";

/**
 * What this job has actually cost, against what the quote said it would.
 *
 * The budget is the attached quote's own cost figures, read live, so it moves
 * when the quote does. Difference is budget minus actual: positive is money
 * left, negative is an overspend.
 */
export function CostsSection({ projectId }: { projectId: Id<"projects"> }) {
  const [quoteId, setQuoteId] = useState<Id<"quotes"> | undefined>(undefined);
  const view = useQuery(api.costs.forProject, { projectId, quoteId });
  const remove = useMutation(api.costs.remove);
  const [editing, setEditing] = useState<CostRow | "new" | null>(null);
  const [confirming, setConfirming] = useState<Id<"projectCosts"> | null>(null);

  const csvRows = useMemo(
    () =>
      view
        ? costRowsForCsv(
            view.costs.map((c) => ({
              category: c.category,
              section: c.section ?? undefined,
              incurredOn: c.incurredOn ?? undefined,
              supplier: c.supplier ?? undefined,
              description: c.description,
              quoteLine: c.quoteLine ?? undefined,
              amountPence: c.amountPence,
              notes: c.notes ?? undefined,
            }))
          )
        : [],
    [view]
  );
  const summaryRows = useMemo(() => (view ? summaryRowsForCsv(view.summary) : []), [view]);

  async function drop(id: Id<"projectCosts">) {
    if (confirming !== id) {
      setConfirming(id);
      return;
    }
    setConfirming(null);
    try {
      await remove({ id });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove it.");
    }
  }

  return (
    <Card className="mt-12">
      <CardHeader>
        <CardTitle>Costs</CardTitle>
        <CardAction className="flex flex-wrap items-center gap-2">
          <CsvExportButton
            filename="costs"
            headers={COST_CSV_HEADERS}
            rows={csvRows}
            disabled={!view}
          />
          <CsvExportButton
            filename="budget-vs-actual"
            headers={SUMMARY_CSV_HEADERS}
            rows={summaryRows}
            disabled={!view}
          />
          <Button size="sm" onClick={() => setEditing("new")}>
            Add a cost
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="text-sm">
        {view === undefined ? (
          <div className="space-y-2">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-5 w-1/3" />
          </div>
        ) : (
          <>
            <BudgetLine view={view} onPick={setQuoteId} />
            {view.summary.categories.length === 0 ? (
              <p className="text-muted-foreground">
                Nothing recorded yet. Add each cost as it comes in and it is set against the
                quote&apos;s budget here.
              </p>
            ) : (
              <SummaryTable summary={view.summary} />
            )}

            {view.costs.length > 0 && (
              <div className="mt-8">
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Recorded costs
                </p>
                <ul className="divide-y divide-border">
                  {view.costs.map((cost) => (
                    <li
                      key={cost._id}
                      className="flex flex-wrap items-center justify-between gap-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="font-medium">
                          {cost.description}
                          {cost.supplier ? (
                            <span className="font-normal text-muted-foreground">
                              {" "}
                              · {cost.supplier}
                            </span>
                          ) : null}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {[
                            categoryLabel(cost.category),
                            cost.section,
                            cost.quoteLine ? `Line: ${cost.quoteLine}` : null,
                            cost.incurredOn,
                            cost.notes,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <span className="mr-2 font-medium tabular-nums">
                          {formatPence(cost.amountPence)}
                        </span>
                        <Button variant="ghost" size="sm" onClick={() => setEditing(cost)}>
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className={confirming === cost._id ? "text-destructive" : undefined}
                          onBlur={() => setConfirming(null)}
                          onClick={() => void drop(cost._id)}
                        >
                          {confirming === cost._id ? "Sure?" : "Remove"}
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </CardContent>

      {editing && view && (
        <CostDialog
          projectId={projectId}
          view={view}
          cost={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

function BudgetLine({ view, onPick }: { view: CostsView; onPick: (id: Id<"quotes">) => void }) {
  if (!view.quote) {
    return (
      <p className="mb-4 text-muted-foreground">
        There is no quote on this production, so there is no budget to compare against. Costs can
        still be recorded. Add a quote above, or write one on the{" "}
        <Link href="/quotes" className="text-foreground underline underline-offset-2">
          Quotes
        </Link>{" "}
        tab.
      </p>
    );
  }
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 text-muted-foreground">
      <span>Budget from</span>
      {view.quotes.length > 1 ? (
        <Select value={view.quote._id} onValueChange={(v) => v && onPick(v as Id<"quotes">)}>
          <SelectTrigger className="h-8 w-56 text-xs">
            <SelectValue>{view.quote.number}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {view.quotes.map((q) => (
              <SelectItem key={q._id} value={q._id}>
                {q.number} ({statusLabel(q.status)})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <Link
          href={quoteHref({ _id: view.quote._id, number: view.quote.number })}
          className="font-medium text-foreground hover:underline"
        >
          {view.quote.number}
        </Link>
      )}
      <span>(what the work costs us, before margins)</span>
    </div>
  );
}

function Money({ pence, signed }: { pence: number; signed?: boolean }) {
  return (
    <span
      className={cn("tabular-nums", signed && pence < 0 && "font-medium text-destructive")}
    >
      {formatPence(pence)}
    </span>
  );
}

function SummaryTable({ summary }: { summary: CostsView["summary"] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[32rem] text-sm">
        <thead>
          <tr className="border-b border-border text-xs text-muted-foreground">
            <th className="py-2 text-left font-medium">Section</th>
            <th className="py-2 text-right font-medium">Budget</th>
            <th className="py-2 text-right font-medium">Actual</th>
            <th className="py-2 text-right font-medium">Difference</th>
          </tr>
        </thead>
        <tbody>
          {summary.categories.map((category) => (
            <SummaryGroup key={category.category} category={category} />
          ))}
          <tr className="border-t border-border font-semibold">
            <td className="py-2">Total</td>
            <td className="py-2 text-right">
              <Money pence={summary.budgetPence} />
            </td>
            <td className="py-2 text-right">
              <Money pence={summary.actualPence} />
            </td>
            <td className="py-2 text-right">
              <Money pence={summary.differencePence} signed />
            </td>
          </tr>
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted-foreground">
        Difference is budget minus actual. A negative figure is an overspend.
      </p>
    </div>
  );
}

function SummaryGroup({ category }: { category: CostsView["summary"]["categories"][number] }) {
  return (
    <>
      <tr className="bg-muted/40 font-medium">
        <td className="px-1 py-1.5">{category.label}</td>
        <td className="py-1.5 text-right">
          <Money pence={category.budgetPence} />
        </td>
        <td className="py-1.5 text-right">
          <Money pence={category.actualPence} />
        </td>
        <td className="py-1.5 text-right">
          <Money pence={category.differencePence} signed />
        </td>
      </tr>
      {category.sections.map((s) => (
        <tr key={s.section} className="text-muted-foreground">
          <td className="py-1 pl-4">{s.section}</td>
          <td className="py-1 text-right">
            <Money pence={s.budgetPence} />
          </td>
          <td className="py-1 text-right">
            <Money pence={s.actualPence} />
          </td>
          <td className="py-1 text-right">
            <Money pence={s.differencePence} signed />
          </td>
        </tr>
      ))}
    </>
  );
}

function CostDialog({
  projectId,
  view,
  cost,
  onClose,
}: {
  projectId: Id<"projects">;
  view: CostsView;
  cost: CostRow | null;
  onClose: () => void;
}) {
  const add = useMutation(api.costs.add);
  const update = useMutation(api.costs.update);
  const [lineId, setLineId] = useState<string>(cost?.quoteLineId ?? NONE);
  const [category, setCategory] = useState<QuoteCategory>(
    (cost?.category as QuoteCategory | undefined) ?? "production"
  );
  const [section, setSection] = useState(cost?.section ?? "");
  const [supplier, setSupplier] = useState(cost?.supplier ?? "");
  const [description, setDescription] = useState(cost?.description ?? "");
  const [amount, setAmount] = useState(cost ? poundsInput(cost.amountPence) : "");
  const [date, setDate] = useState(cost?.incurredOn ?? "");
  const [notes, setNotes] = useState(cost?.notes ?? "");
  const [busy, setBusy] = useState(false);

  const line = view.budgetLines.find((l) => l._id === lineId);
  const sections = useMemo(
    () =>
      [
        ...new Set(
          view.budgetLines
            .filter((l) => l.category === category && l.section)
            .map((l) => l.section as string)
        ),
      ].sort(),
    [view.budgetLines, category]
  );

  async function save() {
    const pence = parsePounds(amount);
    if (pence === null) return void toast.error("Enter the amount.");
    if (description.trim() === "") return void toast.error("Say what it was for.");
    setBusy(true);
    try {
      const fields = {
        description,
        amountPence: pence,
        supplier,
        incurredOn: date,
        notes,
        ...(line
          ? { quoteLineId: line._id }
          : { category, section }),
      };
      if (cost) await update({ id: cost._id, ...fields });
      else await add({ projectId, ...fields });
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save it.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{cost ? "Edit cost" : "Add a cost"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label>Against a quote line</Label>
            <Select value={lineId} onValueChange={(v) => v && setLineId(v)}>
              <SelectTrigger className="w-full">
                <SelectValue>{line ? line.name : "Not against a line"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Not against a line</SelectItem>
                {view.budgetLines.map((l) => (
                  <SelectItem key={l._id} value={l._id}>
                    {l.name}
                    {l.section ? ` · ${l.section}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {line ? (
            <p className="text-xs text-muted-foreground">
              Counted under {categoryLabel(line.category)}
              {line.section ? `, ${line.section}` : ""}.
            </p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Category</Label>
                <Select value={category} onValueChange={(v) => v && setCategory(v as QuoteCategory)}>
                  <SelectTrigger className="w-full">
                    <SelectValue>{categoryLabel(category)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {QUOTE_CATEGORIES.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cost-section">Section</Label>
                <Input
                  id="cost-section"
                  list="cost-sections"
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  placeholder="Optional"
                />
                <datalist id="cost-sections">
                  {sections.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cost-supplier">Supplier</Label>
              <Input
                id="cost-supplier"
                value={supplier}
                onChange={(e) => setSupplier(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cost-date">Date</Label>
              <Input
                id="cost-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cost-description">What it was for</Label>
            <Input
              id="cost-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cost-amount">Amount (£)</Label>
            <Input
              id="cost-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cost-notes">Note</Label>
            <Textarea
              id="cost-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => void save()}>
            {cost ? "Save" : "Add cost"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
