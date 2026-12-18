import { beforeAll, describe, expect, it } from "vitest";
import { person, type Claim, type Person } from "@claimgrid/shared";
import {
  buildSyntheticWorkbook,
  SYNTHETIC_PERSONS,
  SYNTHETIC_TODAY,
} from "../../../test-data/import-fixture";
import { buildPlan, type ImportPlan } from "../src/plan";
import { StructureError, type RawSheet } from "../src/types";
import { readWorkbookBuffer } from "../src/workbook";

const NOW = "2026-11-12T10:00:00.000Z";
const persons: Person[] = SYNTHETIC_PERSONS.map((p) => person.parse(p));

let sheets: RawSheet[];
let plan: ImportPlan;

const run = (s: readonly RawSheet[]) =>
  buildPlan({ sheets: s, persons, existingProviders: [], today: SYNTHETIC_TODAY, now: NOW });

/** Finds an imported claim by its sheet and Excel row number. */
const at = (p: ImportPlan, sheet: string, row: number): Claim => {
  const found = p.claims.find((c) => c.source.sheet === sheet && c.source.row === row);
  if (!found) throw new Error(`no claim for ${sheet} row ${row}`);
  return found;
};

beforeAll(async () => {
  sheets = await readWorkbookBuffer(await buildSyntheticWorkbook());
  plan = run(sheets);
});

describe("row classification", () => {
  it("ignores the empty sheet, year markers, blank rows and stray labels", () => {
    // Anna: 15 rows after the header, minus 2 year markers, 1 stray label, 1 blank = 11 claims.
    expect(plan.claims.filter((c) => c.source.sheet === "Anna")).toHaveLength(11);
    const ignored = plan.report.filter((r) => r.category === "ignored");
    expect(ignored).toHaveLength(1);
    expect(ignored[0]?.originalCells[0]).toBe("Anna");
  });

  it("imports a provider without invoice number as a prescription to review", () => {
    const rx = at(plan, "Anna", 15);
    expect(rx.documentType).toBe("prescription");
    expect(rx.invoiceNumber).toBe("");
    expect(rx.needsReview).toBe(true);
    expect(rx.reviewReasons).toContain("prescription_without_number");
  });

  it("summarizes rows read, imported, skipped and flagged", () => {
    expect(plan.summary.imported).toBe(plan.claims.length);
    expect(plan.summary.rowsRead).toBe(22);
    expect(plan.summary.skipped).toBe(6);
    expect(plan.summary.imported).toBe(16);
  });
});

describe("dates", () => {
  it("converts serial numbers and text dates", () => {
    expect(at(plan, "Anna", 4).submittedDate).toBe("2025-02-03");
    expect(at(plan, "Anna", 5).submittedDate).toBe("2025-03-10"); // the date in brackets wins
    expect(at(plan, "Ben", 4).paidDate).toBe("2026-02-20"); // serial
    expect(at(plan, "Ben", 5).paidDate).toBe("2026-03-15"); // text
  });

  it("never repairs a malformed year, it stores no date and proposes a correction", () => {
    const c = at(plan, "Anna", 11);
    expect(c.submittedDate).toBeUndefined();
    expect(c.reviewReasons).toContain("date_unparseable");
    expect(c.reviewReasons).toContain("missing_submission_date");
    const item = plan.report.find(
      (r) => r.sheet === "Anna" && r.row === 11 && r.category === "flagged",
    );
    expect(item?.originalCells[0]).toBe("12.02.296");
    expect(item?.proposedCorrection).toContain("12.02.2026");
  });

  it("detects a future year by rule", () => {
    const c = at(plan, "Anna", 12);
    expect(c.submittedDate).toBeUndefined();
    expect(c.reviewReasons).toContain("date_implausible");
    const item = plan.report.find(
      (r) => r.sheet === "Anna" && r.row === 12 && r.category === "flagged",
    );
    expect(item?.proposedCorrection).toContain("02.03.2026");
  });
});

describe("submitted and paid columns", () => {
  it("derives paid from a date, paid from X without date, and submitted from an empty paid cell", () => {
    expect(at(plan, "Anna", 4).status).toBe("paid");
    expect(at(plan, "Anna", 4).paidDate).toBe("2025-03-01");
    const unknown = at(plan, "Anna", 10);
    expect(unknown.status).toBe("paid");
    expect(unknown.paidDate).toBeUndefined();
    expect(unknown.reimbursedCents).toBeUndefined();
    expect(at(plan, "Anna", 5).status).toBe("submitted");
  });

  it("never turns missing payment information into paid", () => {
    for (const row of [5, 7, 11, 12, 13, 14, 15, 17]) {
      expect(at(plan, "Anna", row).status).not.toBe("paid");
    }
  });

  it("keeps unusual markers as a note and flags them", () => {
    const c = at(plan, "Anna", 6);
    expect(c.note).toBe("Coaching");
    expect(c.reviewReasons).toContain("unusual_submitted_marker");
  });

  it("flags an empty submitted cell and uses the date in column 1", () => {
    const c = at(plan, "Anna", 7);
    expect(c.status).toBe("submitted");
    expect(c.submittedDate).toBe("2025-04-01");
    expect(c.reviewReasons).toContain("no_submitted_marker");
  });
});

describe("sixth column", () => {
  it("imports a number as reimbursed amount in cents and flags it as unconfirmed", () => {
    const c = at(plan, "Anna", 13);
    expect(c.reimbursedCents).toBe(21500);
    expect(c.reviewReasons).toContain("amount_column_unconfirmed");
    expect(
      plan.report.some((r) => r.category === "amount_column_unconfirmed" && r.row === 13),
    ).toBe(true);
    expect(plan.summary.amountColumnRows).toBe(1);
  });

  it("stores text such as an advance payment in the note", () => {
    expect(at(plan, "Anna", 14).note).toBe("Vorschuss");
  });

  it("leaves the invoice amount empty for imported history (ADR-011)", () => {
    expect(plan.claims.every((c) => c.amountCents === undefined)).toBe(true);
  });
});

describe("invoice numbers, providers and duplicates", () => {
  it("keeps the raw number and normalizes extension and appended name", () => {
    const a = at(plan, "Anna", 4);
    expect(a.invoiceNumberRaw).toBe("Re 107-26.pdf");
    expect(a.invoiceNumber).toBe("RE-107-26");
    const b = at(plan, "Anna", 5);
    expect(b.invoiceNumberRaw).toBe("2025-0042 Anna");
    expect(b.invoiceNumber).toBe("2025-0042");
  });

  it("matches providers by normalized name and lists new ones once", () => {
    const names = plan.newProviders.map((p) => p.name).sort();
    expect(names).toEqual([
      "Apotheke Test",
      "Dr. Muster",
      "Labor Test",
      "Praxis Beispiel",
      "Zahn Test",
    ]);
    expect(at(plan, "Anna", 17).providerId).toBe(at(plan, "Anna", 10).providerId);
    expect(plan.report.filter((r) => r.category === "new_provider")).toHaveLength(5);
  });

  it("imports both rows of a duplicate and flags them", () => {
    const first = at(plan, "Anna", 10);
    const second = at(plan, "Anna", 17);
    expect(first.invoiceNumber).toBe("B-77");
    expect(second.invoiceNumber).toBe("B-77");
    expect(first.reviewReasons).toContain("possible_duplicate");
    expect(second.reviewReasons).toContain("possible_duplicate");
    expect(plan.report.filter((r) => r.category === "possible_duplicate")).toHaveLength(2);
  });
});

describe("report completeness", () => {
  it("has one flagged entry per flagged claim and none for clean claims", () => {
    const flaggedClaims = plan.claims.filter((c) => c.needsReview);
    const flaggedEntries = plan.report.filter((r) => r.category === "flagged");
    expect(flaggedEntries).toHaveLength(flaggedClaims.length);
    for (const claim of flaggedClaims) {
      const entry = flaggedEntries.find(
        (r) => r.sheet === claim.source.sheet && r.row === claim.source.row,
      );
      expect(entry?.reasons).toEqual(claim.reviewReasons);
    }
  });

  it("counts open claims per person and year", () => {
    expect(plan.summary.perPersonYear["Ben Muster"]?.["2026"]).toEqual({ claims: 3, open: 1 });
    expect(plan.summary.perPersonYear["Clara Beispiel"]?.["2025"]).toEqual({ claims: 2, open: 1 });
  });
});

describe("idempotency", () => {
  it("produces identical ids on every run", () => {
    const again = run(sheets);
    expect(again.claims.map((c) => c.id)).toEqual(plan.claims.map((c) => c.id));
    expect(new Set(plan.claims.map((c) => c.id)).size).toBe(plan.claims.length);
  });

  it("produces valid ULIDs that sort by date", () => {
    for (const c of plan.claims) expect(c.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    const early = at(plan, "Anna", 4).id;
    const late = at(plan, "Anna", 17).id;
    expect(early < late).toBe(true);
  });

  it("matches providers that already exist instead of creating them again", () => {
    const existing = plan.newProviders;
    const second = buildPlan({
      sheets,
      persons,
      existingProviders: existing,
      today: SYNTHETIC_TODAY,
      now: NOW,
    });
    expect(second.newProviders).toHaveLength(0);
    expect(second.claims.map((c) => c.providerId)).toEqual(plan.claims.map((c) => c.providerId));
  });
});

describe("structure checks", () => {
  it("fails without a header row", async () => {
    const broken = await readWorkbookBuffer(await buildSyntheticWorkbook({ withoutHeader: true }));
    expect(() => run(broken)).toThrow(StructureError);
  });

  it("fails for a data sheet that maps to no person", async () => {
    const extra = await readWorkbookBuffer(
      await buildSyntheticWorkbook({
        extraSheet: { name: "Dora", rows: [[null, "X-1", "Praxis", "X", null, null]] },
      }),
    );
    expect(() => run(extra)).toThrow(new StructureError("sheet_not_mapped_to_person"));
  });

  it("fails when an active person has no sheet", () => {
    const missing = sheets.filter((s) => s.name !== "Clara");
    expect(() => run(missing)).toThrow(new StructureError("person_sheet_missing"));
  });
});
