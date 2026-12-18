import {
  claim as claimSchema,
  effectiveDate,
  NO_DATE,
  normalizeInvoiceNumber,
  normalizeProviderName,
  yearOf,
  type Claim,
  type Person,
  type Provider,
  type ReviewReason,
} from "@claimgrid/shared";
import { deterministicUlid, providerIdFor } from "./ids";
import { parseSheet } from "./parseSheet";
import { StructureError, type DraftClaim, type RawSheet, type ReportEntry } from "./types";

export interface PlanInput {
  sheets: readonly RawSheet[];
  persons: readonly Person[];
  existingProviders: readonly Provider[];
  /** ISO date, passed in so the plan is reproducible. */
  today: string;
  /** UTC timestamp written to createdAt and updatedAt. */
  now: string;
}

export interface Summary {
  rowsRead: number;
  imported: number;
  skipped: number;
  flagged: number;
  newProviders: number;
  possibleDuplicates: number;
  amountColumnRows: number;
  /** Per person display name and year (or "unknown"): imported and open claims. */
  perPersonYear: Record<string, Record<string, { claims: number; open: number }>>;
}

export interface ImportPlan {
  claims: Claim[];
  newProviders: Provider[];
  report: ReportEntry[];
  summary: Summary;
}

const sheetHasData = (sheet: RawSheet): boolean =>
  sheet.rows.some((r) => r.cells.some((c) => c !== null && String(c).trim() !== ""));

/** Builds the full import plan from the raw sheets. No I/O. */
export function buildPlan(input: PlanInput): ImportPlan {
  const { persons, today } = input;
  const personBySheet = new Map(persons.map((p) => [p.excelSheetName, p]));

  const dataSheets = input.sheets.filter(sheetHasData);
  for (const sheet of dataSheets) {
    if (!personBySheet.has(sheet.name)) throw new StructureError("sheet_not_mapped_to_person");
  }
  for (const person of persons.filter((p) => p.active)) {
    if (!dataSheets.some((s) => s.name === person.excelSheetName)) {
      throw new StructureError("person_sheet_missing");
    }
  }

  const personNames = persons.flatMap((p) => [p.displayName, ...p.aliases]);
  const providers = new Map<string, Provider>();
  for (const p of input.existingProviders) {
    providers.set(p.normalizedName, p);
    for (const alias of p.aliases) providers.set(normalizeProviderName(alias), p);
  }

  const report: ReportEntry[] = [];
  const drafts: { draft: DraftClaim; person: Person }[] = [];
  const counts = { rowsRead: 0, skipped: 0 };
  for (const sheet of dataSheets) {
    const person = personBySheet.get(sheet.name);
    if (!person) continue;
    const parsed = parseSheet(sheet, today);
    counts.rowsRead += parsed.counts.rowsRead;
    counts.skipped += parsed.counts.empty + parsed.counts.yearMarkers + parsed.counts.ignored;
    report.push(...parsed.report);
    for (const draft of parsed.claims) drafts.push({ draft, person });
  }

  // Providers: create on first sight, match by normalized name, list new ones in the report.
  const newProviders: Provider[] = [];
  const providerIdOf = new Map<DraftClaim, string>();
  for (const { draft } of drafts) {
    if (draft.providerNameRaw === undefined) continue;
    const normalizedName = normalizeProviderName(draft.providerNameRaw);
    let provider = providers.get(normalizedName);
    if (!provider) {
      provider = {
        id: providerIdFor(normalizedName),
        name: draft.providerNameRaw,
        normalizedName,
        aliases: [],
      };
      providers.set(normalizedName, provider);
      newProviders.push(provider);
      report.push({
        sheet: draft.sheet,
        row: draft.row,
        category: "new_provider",
        originalCells: [draft.providerNameRaw],
        reasons: ["new_provider"],
      });
    }
    providerIdOf.set(draft, provider.id);
  }

  // Duplicates: same provider and normalized number within the import. Keep both rows.
  const numberOf = new Map<DraftClaim, string>();
  const groups = new Map<string, DraftClaim[]>();
  for (const { draft } of drafts) {
    const number = normalizeInvoiceNumber(draft.invoiceNumberRaw, personNames);
    numberOf.set(draft, number);
    const providerId = providerIdOf.get(draft);
    if (number === "" || providerId === undefined) continue;
    const key = `${providerId}|${number}`;
    groups.set(key, [...(groups.get(key) ?? []), draft]);
  }
  let possibleDuplicates = 0;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const draft of group) {
      possibleDuplicates += 1;
      if (!draft.reviewReasons.includes("possible_duplicate"))
        draft.reviewReasons.push("possible_duplicate");
      const others = group.filter((d) => d !== draft).map((d) => `${d.sheet} row ${d.row}`);
      report.push({
        sheet: draft.sheet,
        row: draft.row,
        category: "possible_duplicate",
        originalCells: [...draft.raw],
        reasons: [`possible_duplicate with ${others.join(", ")}`],
      });
    }
  }

  // Every row with reasons has exactly one "flagged" entry, including rows flagged only as duplicate.
  const flaggedKey = (sheet: string, row: number) => `${sheet}#${row}`;
  const flagged = new Map(
    report.filter((r) => r.category === "flagged").map((r) => [flaggedKey(r.sheet, r.row), r]),
  );
  for (const { draft } of drafts) {
    const existing = flagged.get(flaggedKey(draft.sheet, draft.row));
    if (existing) {
      existing.reasons = [...draft.reviewReasons];
    } else if (draft.reviewReasons.length > 0) {
      report.push({
        sheet: draft.sheet,
        row: draft.row,
        category: "flagged",
        originalCells: [...draft.raw],
        reasons: [...draft.reviewReasons],
      });
    }
  }

  const claims: Claim[] = drafts.map(({ draft, person }) =>
    toClaim(draft, person, {
      providerId: providerIdOf.get(draft),
      invoiceNumber: numberOf.get(draft) ?? "",
      now: input.now,
      today,
    }),
  );

  const perPersonYear: Summary["perPersonYear"] = {};
  drafts.forEach(({ person }, i) => {
    const c = claims[i];
    if (!c) return;
    const date = effectiveDate({
      invoiceDate: c.invoiceDate,
      submittedDate: c.submittedDate,
      yearMarker: drafts[i]?.draft.yearMarker,
    });
    const year = date === NO_DATE ? "unknown" : String(yearOf(date));
    const bucket = ((perPersonYear[person.displayName] ??= {})[year] ??= { claims: 0, open: 0 });
    bucket.claims += 1;
    if (c.status === "submitted" || c.status === "partially_paid") bucket.open += 1;
  });

  return {
    claims,
    newProviders,
    report,
    summary: {
      rowsRead: counts.rowsRead,
      imported: claims.length,
      skipped: counts.skipped,
      flagged: claims.filter((c) => c.needsReview).length,
      newProviders: newProviders.length,
      possibleDuplicates,
      amountColumnRows: report.filter((r) => r.category === "amount_column_unconfirmed").length,
      perPersonYear,
    },
  };
}

function toClaim(
  draft: DraftClaim,
  person: Person,
  ctx: { providerId: string | undefined; invoiceNumber: string; now: string; today: string },
): Claim {
  const reasons: ReviewReason[] = [...new Set(draft.reviewReasons)];
  const date = effectiveDate({ submittedDate: draft.submittedDate, yearMarker: draft.yearMarker });
  const history: Claim["statusHistory"] = [];
  const importNote = (known: boolean) => (known ? "import" : "import: date unknown");
  if (draft.status === "paid" && draft.submittedDate !== undefined) {
    history.push({ status: "submitted", date: draft.submittedDate, note: "import" });
  }
  const finalDate = draft.status === "paid" ? draft.paidDate : draft.submittedDate;
  history.push({
    status: draft.status,
    date: finalDate ?? ctx.today,
    note: importNote(finalDate !== undefined),
  });

  const candidate = {
    id: deterministicUlid(
      date === NO_DATE ? 0 : Date.parse(`${date}T00:00:00Z`),
      `${draft.sheet}|${draft.row}|${draft.rowHash}`,
    ),
    personId: person.id,
    ...(ctx.providerId === undefined ? {} : { providerId: ctx.providerId }),
    documentType: draft.documentType,
    invoiceNumber: ctx.invoiceNumber,
    invoiceNumberRaw: draft.invoiceNumberRaw,
    currency: "EUR",
    status: draft.status,
    statusHistory: history,
    ...(draft.submittedDate === undefined ? {} : { submittedDate: draft.submittedDate }),
    ...(draft.reimbursedCents === undefined ? {} : { reimbursedCents: draft.reimbursedCents }),
    ...(draft.paidDate === undefined ? {} : { paidDate: draft.paidDate }),
    ...(draft.note === undefined ? {} : { note: draft.note }),
    needsReview: reasons.length > 0,
    reviewReasons: reasons,
    source: {
      type: "import",
      sheet: draft.sheet,
      row: draft.row,
      rowHash: draft.rowHash,
      ...(draft.yearMarker === undefined ? {} : { yearMarker: draft.yearMarker }),
    },
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  return claimSchema.parse(candidate);
}
