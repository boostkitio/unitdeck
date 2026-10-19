"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import { useOrganization } from "@clerk/nextjs";
import { toast } from "sonner";
import { api } from "../../../../../../convex/_generated/api";
import { Id } from "../../../../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SearchInput } from "@/components/search-input";
import { CellInput } from "@/components/quotes/cell-input";
import { matchesSearch } from "@/lib/search";
import { formatPence, parsePounds, poundsInput } from "@/lib/money";
import { unitLabel } from "@/lib/quote-labels";

/**
 * Client rates.
 *
 * A client's own rates are a short list of exceptions to the main rate card,
 * not a second card. Anyone can draft them; an admin approves; a quote for
 * that client then prices those lines at the client rate.
 */
export default function ClientRatesPage() {
  const { organization } = useOrganization();
  const clients = useQuery(api.clients.list, organization ? {} : "skip");
  const cards = useQuery(api.clientRateCards.list, organization ? {} : "skip");
  const [clientId, setClientId] = useState<Id<"clients"> | null>(null);

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">Client rates</h1>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            A client&apos;s own prices, kept as exceptions to the main rate card. Anything not listed
            is priced as usual. An admin approves them before a quote uses them.
          </p>
        </div>
        <Button variant="ghost" size="sm" render={<Link href="/quotes/rate-card" />}>
          Back to the rate card
        </Button>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Select value={clientId ?? ""} onValueChange={(v) => setClientId((v || null) as Id<"clients"> | null)}>
          <SelectTrigger className="w-72">
            <SelectValue placeholder="Choose a client">
              {clients?.find((c) => c._id === clientId)?.name}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(clients ?? []).map((c) => (
              <SelectItem key={c._id} value={c._id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {cards && cards.length > 0 && (
        <ul className="mt-4 divide-y divide-border rounded-md border border-border text-sm">
          {cards.map((card) => (
            <li key={card._id}>
              <button
                type="button"
                onClick={() => setClientId(card.clientId)}
                className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors hover:bg-muted/60"
              >
                <span className="font-medium">{card.clientName}</span>
                <span className="text-xs text-muted-foreground">
                  {card.overrideCount} rate{card.overrideCount === 1 ? "" : "s"} ·{" "}
                  {card.status === "approved" ? "Approved" : "Draft, waiting for approval"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {clientId ? (
        <ClientCard key={clientId} clientId={clientId} />
      ) : (
        <p className="mt-8 text-sm text-muted-foreground">
          Choose a client to see or start their rates.
        </p>
      )}
    </div>
  );
}

function ClientCard({ clientId }: { clientId: Id<"clients"> }) {
  const view = useQuery(api.clientRateCards.get, { clientId });
  const access = useQuery(api.clientRateCards.access, {});
  const items = useQuery(api.rateCard.list, {});
  const setRate = useMutation(api.clientRateCards.setRate);
  const clearRate = useMutation(api.clientRateCards.clearRate);
  const approve = useMutation(api.clientRateCards.approve);
  const removeCard = useMutation(api.clientRateCards.remove);
  const [search, setSearch] = useState("");
  const [confirming, setConfirming] = useState(false);

  const held = useMemo(() => new Set(view?.overrides.map((o) => o.itemId)), [view]);
  const matches = useMemo(() => {
    if (!items || search.trim().length < 2) return [];
    return items
      .filter((i) => !held.has(i._id) && matchesSearch(search, [i.name, i.section]))
      .slice(0, 8);
  }, [items, held, search]);

  async function run(action: Promise<unknown>, failure: string, success?: string) {
    try {
      await action;
      if (success) toast.success(success);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : failure);
    }
  }

  if (view === undefined) return <Skeleton className="mt-8 h-64 w-full" />;
  const card = view.card;

  return (
    <div className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-heading text-lg font-semibold">{view.client.name}</h2>
          <p className="text-xs text-muted-foreground">
            {!card
              ? "No client rates yet. Add a line below to start."
              : card.status === "approved"
                ? `Approved${card.approvedAt ? ` on ${new Date(card.approvedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}` : ""}. Quotes for this client use these rates. Changing one sends it back for approval.`
                : "Draft. Quotes for this client use the main rate card until an admin approves this."}
          </p>
        </div>
        {card && (
          <div className="flex items-center gap-2">
            {card.status === "draft" &&
              (access?.canApprove ? (
                <Button
                  size="sm"
                  onClick={() =>
                    void run(
                      approve({ clientId }),
                      "Could not approve it.",
                      "Approved. New quotes for this client use these rates."
                    )
                  }
                >
                  Approve
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">An admin needs to approve this.</span>
              ))}
            <Button
              variant="ghost"
              size="sm"
              className={confirming ? "text-destructive" : undefined}
              onBlur={() => setConfirming(false)}
              onClick={() => {
                if (!confirming) return setConfirming(true);
                setConfirming(false);
                void run(removeCard({ clientId }), "Could not delete it.", "Client rates deleted.");
              }}
            >
              {confirming ? "Sure?" : "Delete"}
            </Button>
          </div>
        )}
      </div>

      <div className="mt-6 max-w-xl">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Find a rate card line to give this client a price for"
        />
        {matches.length > 0 && (
          <ul className="mt-2 divide-y divide-border rounded-md border border-border text-sm">
            {matches.map((item) => (
              <li key={item._id}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-muted/60"
                  onClick={() =>
                    void run(
                      setRate({
                        clientId,
                        itemId: item._id,
                        // Starts at the cost, as a visible placeholder to edit.
                        ratePence: item.costPence,
                      }).then(() => setSearch("")),
                      "Could not add it."
                    )
                  }
                >
                  <span className="min-w-0 truncate">
                    {item.name}
                    <span className="ml-2 text-xs text-muted-foreground">{item.section}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    cost {formatPence(item.costPence)} per {unitLabel(item.unit).toLowerCase()}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {view.overrides.length > 0 && (
        <Table className="mt-6">
          <TableHeader>
            <TableRow>
              <TableCell className="font-medium">Line</TableCell>
              <TableCell className="font-medium">Per</TableCell>
              <TableCell className="text-right font-medium">Main rate</TableCell>
              <TableCell className="text-right font-medium">Client rate</TableCell>
              <TableCell />
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.overrides.map((o) => (
              <TableRow key={o.itemId}>
                <TableCell>
                  {o.name}
                  <span className="ml-2 text-xs text-muted-foreground">{o.section}</span>
                </TableCell>
                <TableCell className="text-muted-foreground">{unitLabel(o.unit)}</TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">
                  {formatPence(o.mainRatePence)}
                </TableCell>
                <TableCell className="w-32 p-1">
                  <CellInput
                    align="right"
                    inputMode="decimal"
                    value={poundsInput(o.ratePence)}
                    onCommit={(text) => {
                      const pence = parsePounds(text);
                      if (pence === null || pence < 0) return void toast.error("Enter a price.");
                      return run(
                        setRate({ clientId, itemId: o.itemId, ratePence: pence }),
                        "Could not save the rate."
                      );
                    }}
                  />
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void run(clearRate({ clientId, itemId: o.itemId }), "Could not remove it.")
                    }
                  >
                    Remove
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {card && view.overrides.length > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          The main rate is shown at the standard margins. A quote with different margins would show a
          different main rate; the client rate stays as set here.
        </p>
      )}
    </div>
  );
}
