"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../convex/_generated/api";
import { Id } from "../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";

/**
 * Which rate card a quote is priced from.
 *
 * Always shown, so nobody has to guess whether a client's own rates went in.
 * Where the client has an approved card the quote is not using yet, it offers
 * to apply it.
 */
export function QuoteRateCardNote({ quoteId }: { quoteId: Id<"quotes"> }) {
  const status = useQuery(api.clientRateCards.forQuote, { quoteId });
  const apply = useMutation(api.clientRateCards.applyToQuote);
  const [busy, setBusy] = useState(false);

  if (!status) return null;

  async function run() {
    setBusy(true);
    try {
      const result = await apply({ quoteId });
      toast.success(
        result.changed === 0
          ? "Client rates applied. No lines needed changing."
          : `Client rates applied to ${result.changed} line${result.changed === 1 ? "" : "s"}.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not apply the client rates.");
    } finally {
      setBusy(false);
    }
  }

  const applyingElsewhere = status.availableId !== null && status.availableId !== status.appliedId;

  return (
    <p className="mt-1 text-xs text-muted-foreground">
      Rates:{" "}
      {status.appliedLabel ? (
        <span className="font-medium text-foreground">
          {status.appliedLabel}
          {status.appliedLive ? "" : " (being edited, so new lines use the main rate card)"}
        </span>
      ) : (
        "main rate card"
      )}
      {applyingElsewhere && status.availableLabel && (
        <Button
          variant="secondary"
          size="xs"
          className="ml-2 align-middle"
          disabled={busy}
          onClick={() => void run()}
        >
          Use {status.availableLabel}
        </Button>
      )}
    </p>
  );
}
