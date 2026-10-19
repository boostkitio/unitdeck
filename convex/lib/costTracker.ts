/**
 * The cost tracker's arithmetic.
 *
 * Budget is what the quote says the work will cost us (cost, not the price the
 * client is charged), by category and section. Actual is what has been spent.
 * Difference is budget minus actual, so a positive figure is money left and a
 * negative one is an overspend. Everything is in pence.
 */

export const COST_CATEGORIES = ["pre", "production", "art", "equipment", "travel", "post"] as const;
export type CostCategory = (typeof COST_CATEGORIES)[number];

export const COST_CATEGORY_LABELS: Record<CostCategory, string> = {
  pre: "Pre Production",
  production: "Production",
  art: "Art Department / Location",
  equipment: "Equipment",
  travel: "Travel and Accommodation",
  post: "Post Production",
};

/** The heading used for a cost that was not given a section. */
export const NO_SECTION = "General";

export type BudgetLine = {
  category: CostCategory;
  section?: string;
  budgetPence: number;
};

export type ActualCost = {
  category: CostCategory;
  section?: string;
  amountPence: number;
};

export type SectionSummary = {
  section: string;
  budgetPence: number;
  actualPence: number;
  differencePence: number;
};

export type CategorySummary = {
  category: CostCategory;
  label: string;
  budgetPence: number;
  actualPence: number;
  differencePence: number;
  sections: SectionSummary[];
};

export type CostSummary = {
  categories: CategorySummary[];
  budgetPence: number;
  actualPence: number;
  differencePence: number;
};

function sectionKey(section: string | undefined): string {
  return (section ?? "").trim().toLowerCase();
}

/**
 * Budget against actual, by category and by section inside it.
 *
 * A cost whose section the quote does not have still counts: it gets a section
 * of its own with no budget, so an overspend never disappears for want of a
 * heading to sit under. Categories with nothing in them are left out.
 */
export function summariseCosts(budget: BudgetLine[], actuals: ActualCost[]): CostSummary {
  type Acc = { section: string; budget: number; actual: number };
  const byCategory = new Map<CostCategory, Map<string, Acc>>();

  function bucket(category: CostCategory, section: string | undefined): Acc {
    let sections = byCategory.get(category);
    if (!sections) {
      sections = new Map();
      byCategory.set(category, sections);
    }
    const key = sectionKey(section);
    let acc = sections.get(key);
    if (!acc) {
      acc = { section: section?.trim() || NO_SECTION, budget: 0, actual: 0 };
      sections.set(key, acc);
    }
    return acc;
  }

  for (const line of budget) bucket(line.category, line.section).budget += line.budgetPence;
  for (const cost of actuals) bucket(cost.category, cost.section).actual += cost.amountPence;

  const categories: CategorySummary[] = [];
  for (const category of COST_CATEGORIES) {
    const sections = byCategory.get(category);
    if (!sections) continue;
    const rows = [...sections.values()]
      .filter((s) => s.budget !== 0 || s.actual !== 0)
      .map((s) => ({
        section: s.section,
        budgetPence: s.budget,
        actualPence: s.actual,
        differencePence: s.budget - s.actual,
      }));
    if (rows.length === 0) continue;
    const budgetPence = rows.reduce((sum, s) => sum + s.budgetPence, 0);
    const actualPence = rows.reduce((sum, s) => sum + s.actualPence, 0);
    categories.push({
      category,
      label: COST_CATEGORY_LABELS[category],
      budgetPence,
      actualPence,
      differencePence: budgetPence - actualPence,
      sections: rows,
    });
  }

  const budgetPence = categories.reduce((sum, c) => sum + c.budgetPence, 0);
  const actualPence = categories.reduce((sum, c) => sum + c.actualPence, 0);
  return { categories, budgetPence, actualPence, differencePence: budgetPence - actualPence };
}

/**
 * Which quote is the budget when a production has several.
 *
 * The newest accepted one, because that is what was agreed; failing that the
 * newest that has not been declined; failing that the newest of all.
 */
export function pickBudgetQuote<
  Q extends { _creationTime: number; status: "draft" | "sent" | "accepted" | "declined" },
>(quotes: Q[]): Q | null {
  const newest = (list: Q[]) =>
    list.length === 0 ? null : list.reduce((a, b) => (b._creationTime > a._creationTime ? b : a));
  return (
    newest(quotes.filter((q) => q.status === "accepted")) ??
    newest(quotes.filter((q) => q.status !== "declined")) ??
    newest(quotes)
  );
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** Pence as "1234.50": a plain number a spreadsheet reads as a number. */
export function poundsText(pence: number): string {
  const negative = pence < 0;
  const abs = Math.abs(Math.round(pence));
  const text = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
  return negative ? `-${text}` : text;
}

/**
 * Free text made safe to open in a spreadsheet. A cell that starts with =, +,
 * - or @ is read as a formula, so one of those is given a leading apostrophe.
 */
export function safeText(value: string | undefined | null): string {
  const text = (value ?? "").trim();
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

export type CostRow = {
  category: CostCategory;
  section?: string;
  incurredOn?: string;
  supplier?: string;
  description: string;
  quoteLine?: string;
  amountPence: number;
  notes?: string;
};

export const COST_CSV_HEADERS = [
  "Category",
  "Section",
  "Date",
  "Supplier",
  "Description",
  "Quote line",
  "Amount (GBP)",
  "Notes",
];

/** One row per recorded cost, with the amount in a column of its own. */
export function costRowsForCsv(costs: CostRow[]): string[][] {
  return costs.map((c) => [
    COST_CATEGORY_LABELS[c.category],
    safeText(c.section),
    c.incurredOn ?? "",
    safeText(c.supplier),
    safeText(c.description),
    safeText(c.quoteLine),
    poundsText(c.amountPence),
    safeText(c.notes),
  ]);
}

export const SUMMARY_CSV_HEADERS = [
  "Category",
  "Section",
  "Budget (GBP)",
  "Actual (GBP)",
  "Difference (GBP)",
];

/** Budget, actual and difference per section, then per category, then in total. */
export function summaryRowsForCsv(summary: CostSummary): string[][] {
  const rows: string[][] = [];
  for (const category of summary.categories) {
    for (const s of category.sections) {
      rows.push([
        category.label,
        safeText(s.section),
        poundsText(s.budgetPence),
        poundsText(s.actualPence),
        poundsText(s.differencePence),
      ]);
    }
    rows.push([
      category.label,
      "Total",
      poundsText(category.budgetPence),
      poundsText(category.actualPence),
      poundsText(category.differencePence),
    ]);
  }
  rows.push([
    "All categories",
    "Total",
    poundsText(summary.budgetPence),
    poundsText(summary.actualPence),
    poundsText(summary.differencePence),
  ]);
  return rows;
}
