import { expect, test } from "vitest";
import { parseCsv, toCsv } from "./csv";
import {
  QUOTE_CSV_HEADERS,
  RATE_CARD_CSV_HEADERS,
  quoteCsvRows,
  quoteTsv,
  rateCardCsvRows,
  tsvCell,
  type ExportQuote,
} from "./quote-export";

const quote: ExportQuote = {
  vatBp: 2000,
  lines: [
    {
      category: "production",
      section: "PRODUCTION CREW",
      name: 'DoP, "Lead" (Sony FX9)',
      clientNotes: "Includes\nprep day",
      unit: "day",
      pax: 2,
      unitAmount: 3,
      ratePence: 55000,
    },
    {
      category: "production",
      section: "PRODUCTION CREW",
      name: "Unpriced runner",
      unit: "day",
      pax: 0,
      unitAmount: 0,
      ratePence: 15000,
    },
    {
      category: "post",
      section: "EDIT",
      name: "Stock £ licence",
      unit: "generic",
      pax: 1,
      unitAmount: 1,
      ratePence: 2180000,
    },
  ],
  byCategory: [
    { category: "pre", label: "Pre Production", totals: { total: 0 } },
    { category: "production", label: "Production", totals: { total: 330000 } },
    { category: "post", label: "Post Production", totals: { total: 2180000 } },
  ],
  totals: { discount: 0, netTotal: 2510000, vat: 502000, grossTotal: 3012000 },
};

test("the CSV has one row per priced line, subtotals and the totals", () => {
  const rows = quoteCsvRows(quote);
  // Two priced lines, two subtotals, net, VAT and gross. The unpriced line and
  // the empty category are left out.
  expect(rows).toHaveLength(2 + 2 + 3);
  expect(rows[0].slice(4)).toEqual(["2", "3", "Day", "550.00", "3300.00"]);
  expect(rows[1][2]).toBe("Subtotal Production");
  expect(rows[1][8]).toBe("3300.00");
  expect(rows.at(-3)).toEqual(["", "", "Total (exc VAT)", "", "", "", "", "", "25100.00"]);
  expect(rows.at(-2)?.[2]).toBe("VAT at 20%");
  expect(rows.at(-1)?.[8]).toBe("30120.00");
});

test("money is a plain number in its own column, with no symbol or separator", () => {
  const rows = quoteCsvRows(quote);
  for (const row of rows) expect(row[8]).toMatch(/^-?\d+\.\d{2}$/);
  expect(rows[0][7]).toBe("550.00");
});

test("commas, quotes, newlines and pound signs survive a round trip through CSV", () => {
  const text = toCsv(QUOTE_CSV_HEADERS, quoteCsvRows(quote));
  const back = parseCsv(text);
  expect(back[0]).toEqual(QUOTE_CSV_HEADERS);
  expect(back[1][2]).toBe('DoP, "Lead" (Sony FX9)');
  expect(back[1][3]).toBe("Includes\nprep day");
  expect(back.find((r) => r[2].startsWith("Stock"))?.[2]).toBe("Stock £ licence");
});

test("a discount is its own negative row", () => {
  const rows = quoteCsvRows({
    ...quote,
    totals: { ...quote.totals, discount: 100000, netTotal: 2410000 },
  });
  expect(rows.find((r) => r[2] === "Discount")?.[8]).toBe("-1000.00");
});

test("the QuickBooks rows are name, description, quantity, rate and amount", () => {
  const lines = quoteTsv(quote).split("\n");
  expect(lines).toHaveLength(2);
  const [name, description, quantity, rate, amount] = lines[0].split("\t");
  expect(name).toBe('DoP, "Lead" (Sony FX9)');
  // People times days is the one quantity QuickBooks has; the sum is kept in
  // the description. The line break in the note does not split the row.
  expect(description).toBe("Includes prep day - 2 x 3 day");
  expect(quantity).toBe("6");
  expect(rate).toBe("550.00");
  expect(amount).toBe("3300.00");
  expect(lines[1].split("\t")).toEqual(["Stock £ licence", "", "1", "21800.00", "21800.00"]);
});

test("tabs and line breaks in a cell cannot split the grid", () => {
  expect(tsvCell("a\tb\r\nc")).toBe("a b c");
});

test("a hand-set category total comes through as an adjustment so the rows add up", () => {
  const tsv = quoteTsv({
    ...quote,
    byCategory: [
      { category: "production", label: "Production", totals: { total: 350000 } },
      { category: "post", label: "Post Production", totals: { total: 2180000 } },
    ],
  });
  const adjustment = tsv.split("\n").find((l) => l.startsWith("Adjustment"));
  expect(adjustment?.split("\t")[4]).toBe("200.00");
});

test("the rate card CSV uses the item name as the product name", () => {
  const rows = rateCardCsvRows(
    [
      {
        category: "production",
        section: "PRODUCTION CREW",
        name: "Camera Op, 1st AC",
        notes: "Day rate",
        unit: "day",
        costPence: 45719,
      },
    ],
    { contingencyBp: 1000, profitBp: 1000, insuranceBp: 30 }
  );
  const csv = parseCsv(toCsv(RATE_CARD_CSV_HEADERS, rows));
  expect(csv[1][0]).toBe("Camera Op, 1st AC");
  expect(csv[1][1]).toBe("Service");
  // 457.19 x 1.203 rounds up to the nearest fiver.
  expect(csv[1][3]).toBe("550.00");
  expect(csv[1][4]).toBe("457.19");
  expect(csv[1][5]).toBe("Production");
});
