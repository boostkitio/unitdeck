"use client";

import { CsvExportButton } from "@/components/csv-export-button";
import { QUOTE_CSV_HEADERS, quoteCsvRows, type ExportQuote } from "@/lib/quote-export";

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
  return (
    <CsvExportButton
      filename={fileName}
      headers={QUOTE_CSV_HEADERS}
      rows={quoteCsvRows(quote)}
    />
  );
}
