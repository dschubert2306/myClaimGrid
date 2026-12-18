import type { ClaimStatus, ReviewReason } from "@claimgrid/shared";

export type CellValue = string | number | null;

/** One worksheet row. Columns A to F, in the order of IMPORT_SPEC.md. */
export interface RawRow {
  /** 1-based Excel row number. */
  row: number;
  cells: readonly CellValue[];
  /** Original cell texts for the report. Real data, never logged. */
  raw: readonly string[];
}

export interface RawSheet {
  name: string;
  rows: readonly RawRow[];
}

export type ReportCategory =
  "flagged" | "ignored" | "new_provider" | "possible_duplicate" | "amount_column_unconfirmed";

export interface ReportEntry {
  sheet: string;
  row: number;
  category: ReportCategory;
  originalCells: string[];
  reasons: string[];
  proposedCorrection?: string;
}

/** A claim as read from one Excel row, before providers and ids are resolved. */
export interface DraftClaim {
  sheet: string;
  row: number;
  rowHash: string;
  raw: string[];
  documentType: "invoice" | "prescription";
  invoiceNumberRaw: string;
  providerNameRaw?: string;
  submittedDate?: string;
  paidDate?: string;
  status: Extract<ClaimStatus, "ready_to_submit" | "submitted" | "paid">;
  reimbursedCents?: number;
  note?: string;
  reviewReasons: ReviewReason[];
  /** Year of the last year marker row above this row. */
  yearMarker?: number;
  proposals: string[];
}

export interface SheetResult {
  claims: DraftClaim[];
  report: ReportEntry[];
  counts: { rowsRead: number; empty: number; yearMarkers: number; ignored: number; claims: number };
}

/** The workbook does not look like IMPORT_SPEC.md describes. The CLI exits non-zero. */
export class StructureError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "StructureError";
  }
}
