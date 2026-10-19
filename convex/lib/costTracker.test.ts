import { expect, test } from "vitest";
import { csvCell, parseCsv, toCsv } from "../../src/lib/csv";
import {
  COST_CSV_HEADERS,
  SUMMARY_CSV_HEADERS,
  costRowsForCsv,
  pickBudgetQuote,
  poundsText,
  safeText,
  summariseCosts,
  summaryRowsForCsv,
} from "./costTracker";

test("sections are matched without regard to case or spacing, and totals add up", () => {
  const summary = summariseCosts(
    [
      { category: "production", section: "Crew", budgetPence: 1000 },
      { category: "production", section: "crew ", budgetPence: 500 },
      { category: "post", budgetPence: 700 },
    ],
    [
      { category: "production", section: "CREW", amountPence: 2000 },
      { category: "post", amountPence: 100 },
    ]
  );
  expect(summary.categories.map((c) => c.category)).toEqual(["production", "post"]);
  expect(summary.categories[0].sections).toHaveLength(1);
  expect(summary.categories[0]).toMatchObject({
    budgetPence: 1500,
    actualPence: 2000,
    differencePence: -500,
  });
  expect(summary.categories[1].sections[0].section).toBe("General");
  expect(summary).toMatchObject({ budgetPence: 2200, actualPence: 2100, differencePence: 100 });
});

test("an empty production summarises to nothing", () => {
  expect(summariseCosts([], [])).toEqual({
    categories: [],
    budgetPence: 0,
    actualPence: 0,
    differencePence: 0,
  });
});

test("the accepted quote wins, then the newest that is not declined", () => {
  const quotes = [
    { id: "a", _creationTime: 1, status: "accepted" as const },
    { id: "b", _creationTime: 3, status: "sent" as const },
    { id: "c", _creationTime: 2, status: "accepted" as const },
  ];
  expect(pickBudgetQuote(quotes)!.id).toBe("c");
  expect(pickBudgetQuote(quotes.slice(1, 2))!.id).toBe("b");
  expect(pickBudgetQuote([{ id: "d", _creationTime: 1, status: "declined" as const }])!.id).toBe(
    "d"
  );
  expect(pickBudgetQuote([])).toBeNull();
});

test("money is written as a plain number a spreadsheet can add up", () => {
  expect(poundsText(123450)).toBe("1234.50");
  expect(poundsText(5)).toBe("0.05");
  expect(poundsText(-2000)).toBe("-20.00");
  expect(poundsText(0)).toBe("0.00");
});

test("text that would run as a formula is defused", () => {
  expect(safeText("=SUM(A1:A9)")).toBe("'=SUM(A1:A9)");
  expect(safeText("+44 7700")).toBe("'+44 7700");
  expect(safeText("  plain ")).toBe("plain");
  expect(safeText(undefined)).toBe("");
});

test("the costs CSV keeps amounts in their own column and escapes awkward text", () => {
  const rows = costRowsForCsv([
    {
      category: "equipment",
      section: "CAMERAS",
      incurredOn: "2026-10-01",
      supplier: 'Hire, "Pro" Ltd',
      description: "Lens\nhire",
      quoteLine: "FX9",
      amountPence: 120050,
      notes: "Café £ naïve",
    },
    { category: "post", description: "=cmd", amountPence: -500 },
  ]);
  const csv = toCsv(COST_CSV_HEADERS, rows);
  const parsed = parseCsv(csv);

  expect(parsed[0]).toEqual(COST_CSV_HEADERS);
  expect(parsed[1]).toEqual([
    "Equipment",
    "CAMERAS",
    "2026-10-01",
    'Hire, "Pro" Ltd',
    "Lens\nhire",
    "FX9",
    "1200.50",
    "Café £ naïve",
  ]);
  expect(parsed[2][4]).toBe("'=cmd");
  expect(parsed[2][6]).toBe("-5.00");
  // CRLF line endings, and a quoted cell where a comma or quote needs it.
  expect(csv).toContain("\r\n");
  expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
});

test("the summary CSV has section, category and grand total rows", () => {
  const summary = summariseCosts(
    [{ category: "production", section: "Crew", budgetPence: 10000 }],
    [{ category: "production", section: "Crew", amountPence: 12500 }]
  );
  const parsed = parseCsv(toCsv(SUMMARY_CSV_HEADERS, summaryRowsForCsv(summary)));
  expect(parsed).toEqual([
    SUMMARY_CSV_HEADERS,
    ["Production", "Crew", "100.00", "125.00", "-25.00"],
    ["Production", "Total", "100.00", "125.00", "-25.00"],
    ["All categories", "Total", "100.00", "125.00", "-25.00"],
  ]);
});
