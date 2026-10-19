"use client";

import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CsvExportButton } from "@/components/csv-export-button";
import {
  QUOTE_CSV_HEADERS,
  quoteCsvRows,
  quoteTsv,
  type ExportQuote,
} from "@/lib/quote-export";

/**
 * Takes the quote out of UnitDeck: a spreadsheet of its lines for the wrap
 * sheet, and the lines on the clipboard for QuickBooks.
 */
export function QuoteExportButtons({
  quote,
  fileName,
}: {
  quote: ExportQuote;
  /** Without the extension. */
  fileName: string;
}) {
  async function copyForQuickBooks() {
    const tsv = quoteTsv(quote);
    if (tsv.length === 0) {
      toast.error("Nothing is priced on this quote yet.");
      return;
    }
    try {
      await navigator.clipboard.writeText(tsv);
      toast.success("Copied. Paste it into the line items in QuickBooks.");
    } catch {
      toast.error("Could not reach the clipboard. Allow clipboard access and try again.");
    }
  }

  return (
    <>
      <CsvExportButton
        filename={fileName}
        headers={QUOTE_CSV_HEADERS}
        rows={quoteCsvRows(quote)}
      />
      <Button
        variant="outline"
        size="sm"
        title="Copies the priced lines as name, description, quantity, rate and amount, ready to paste into the line items on a QuickBooks invoice."
        onClick={() => void copyForQuickBooks()}
      >
        Copy lines for QuickBooks
      </Button>
    </>
  );
}
