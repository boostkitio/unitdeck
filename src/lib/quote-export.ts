import { rateFromCost, type Margins } from "../../convex/lib/quoteMath";
import { categoryLabel, unitLabel } from "./quote-labels";

/**
 * A quote's lines as rows for other programs: a spreadsheet, and QuickBooks.
 *
 * Pure functions over plain data so the escaping and the figures can be tested
 * without a browser. Money leaves here as plain numbers to two places, with no
 * pound sign or thousands separator, because a spreadsheet only treats a cell
 * as a number when it looks like one.
 */

/** The parts of a quote line an export needs. */
export type ExportLine = {
  category: string;
  section?: string;
  name: string;
  clientNotes?: string;
  unit: string;
  pax: number;
  unitAmount: number;
  ratePence: number;
};

export type ExportCategory = {
  category: string;
  label: string;
  totals: { total: number };
};

export type ExportQuote = {
  lines: ExportLine[];
  byCategory: ExportCategory[];
  totals: { discount: number; netTotal: number; vat: number; grossTotal: number };
  vatBp: number;
};

/** 123456 pence to "1234.56". */
export function poundsPlain(pence: number): string {
  return (pence / 100).toFixed(2);
}

/** A count to at most two places, without trailing zeros: 3, 1.5, 0.25. */
export function plainNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** What a line comes to, the same sum the client copy does. */
export function lineAmount(line: ExportLine): number {
  return Math.round(line.ratePence * line.pax * line.unitAmount);
}

/** Lines somebody has actually priced: the ones the client copy prints. */
function pricedLines(lines: ExportLine[]): ExportLine[] {
  return lines.filter((l) => l.pax > 0 && l.unitAmount > 0);
}

export const QUOTE_CSV_HEADERS = [
  "Category",
  "Section",
  "Item",
  "Description",
  "Quantity",
  "Days or units",
  "Unit",
  "Rate (£)",
  "Total (£)",
];

/**
 * Rows for the quote as a spreadsheet: each priced line under its heading, a
 * subtotal row after each category, then the discount, net, VAT and gross.
 * Feed them to `toCsv` with `QUOTE_CSV_HEADERS`.
 */
export function quoteCsvRows(quote: ExportQuote): string[][] {
  const rows: string[][] = [];
  const priced = pricedLines(quote.lines);

  for (const category of quote.byCategory) {
    const lines = priced.filter((l) => l.category === category.category);
    if (lines.length === 0) continue;
    for (const line of lines) {
      rows.push([
        category.label,
        line.section ?? "",
        line.name,
        line.clientNotes ?? "",
        String(line.pax),
        plainNumber(line.unitAmount),
        unitLabel(line.unit),
        poundsPlain(line.ratePence),
        poundsPlain(lineAmount(line)),
      ]);
    }
    rows.push([category.label, "", `Subtotal ${category.label}`, "", "", "", "", "", poundsPlain(category.totals.total)]);
  }

  const summary = (label: string, pence: number) =>
    rows.push(["", "", label, "", "", "", "", "", poundsPlain(pence)]);
  if (quote.totals.discount > 0) summary("Discount", -quote.totals.discount);
  summary("Total (exc VAT)", quote.totals.netTotal);
  summary(`VAT at ${plainNumber(quote.vatBp / 100)}%`, quote.totals.vat);
  summary("Total (inc VAT)", quote.totals.grossTotal);
  return rows;
}

/** A tab-separated cell: tabs and line breaks would split the grid, so they go. */
export function tsvCell(value: string): string {
  return value.replace(/[\t\r\n]+/g, " ").trim();
}

/**
 * The quote's priced lines as tab-separated rows for QuickBooks' line-item
 * grid: product or service, description, quantity, rate, amount, with no
 * header row because the grid has its own.
 *
 * QuickBooks has one quantity per line, so people and days are multiplied
 * together and the breakdown goes in the description. The product name is the
 * rate card item name, which is what the products and services list should be
 * built from. A category total set by hand is not on any one line, so the
 * difference comes through as an adjustment row and the rows add up to the
 * quote's net total.
 */
export function quoteTsv(quote: ExportQuote): string {
  const rows: string[][] = [];
  const priced = pricedLines(quote.lines);
  let summed = 0;

  for (const line of priced) {
    const quantity = line.pax * line.unitAmount;
    const amount = lineAmount(line);
    summed += amount;
    const breakdown =
      line.pax !== 1
        ? `${plainNumber(line.pax)} x ${plainNumber(line.unitAmount)} ${unitLabel(line.unit).toLowerCase()}`
        : "";
    rows.push([
      line.name,
      [line.clientNotes, breakdown].filter(Boolean).join(" - "),
      plainNumber(quantity),
      poundsPlain(line.ratePence),
      poundsPlain(amount),
    ]);
  }

  const charged = quote.byCategory.reduce((sum, c) => sum + c.totals.total, 0);
  if (priced.length > 0 && charged !== summed) {
    rows.push(["Adjustment", "Rounded to the quoted category totals", "1", poundsPlain(charged - summed), poundsPlain(charged - summed)]);
  }
  if (quote.totals.discount > 0) {
    rows.push(["Discount", "", "1", poundsPlain(-quote.totals.discount), poundsPlain(-quote.totals.discount)]);
  }
  return rows.map((row) => row.map(tsvCell).join("\t")).join("\n");
}

export const RATE_CARD_CSV_HEADERS = [
  "Product/Service Name",
  "Type",
  "Sales Description",
  "Sales Price / Rate",
  "Cost",
  "Category",
  "Section",
  "Unit",
];

type RateCardRow = {
  category: string;
  section: string;
  name: string;
  notes?: string;
  unit: string;
  costPence: number;
};

/**
 * The rate card as a list to build or update QuickBooks products and services
 * from. The name is the rate card item name, exactly, so a quote line and its
 * QuickBooks product match. The sales price is the client rate at the margins
 * given, which is what a new quote would start the line at.
 */
export function rateCardCsvRows(
  items: RateCardRow[],
  margins: Margins,
  roundToPence = 500
): string[][] {
  return items.map((item) => [
    item.name,
    "Service",
    item.notes ?? "",
    poundsPlain(rateFromCost(item.costPence, margins, roundToPence)),
    poundsPlain(item.costPence),
    categoryLabel(item.category),
    item.section,
    unitLabel(item.unit),
  ]);
}
