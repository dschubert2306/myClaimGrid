import { z } from 'zod';
import { isIsoDate } from './dates';

/** Validate every external input with these schemas (CLAUDE.md). */

export const isoDate = z.string().refine(isIsoDate, 'must be an ISO date (YYYY-MM-DD)');
export const timestamp = z.iso.datetime();
export const cents = z.number().int();
export const currency = z.string().regex(/^[A-Z]{3}$/);

export const CLAIM_STATUSES = [
  'draft',
  'ready_to_submit',
  'submitted',
  'partially_paid',
  'paid',
  'rejected',
] as const;
export const claimStatus = z.enum(CLAIM_STATUSES);
export type ClaimStatus = z.infer<typeof claimStatus>;

export const DOCUMENT_TYPES = ['invoice', 'prescription'] as const;
export const documentType = z.enum(DOCUMENT_TYPES);

/** Machine readable reasons a claim needs review. The list grows with the importer and pipeline. */
export const REVIEW_REASONS = [
  'amount_column_unconfirmed',
  'possible_duplicate',
  'date_unparseable',
  'date_implausible',
  'date_from_submission',
  'date_from_year_marker',
  'no_submitted_marker',
  'unusual_submitted_marker',
  'prescription_without_number',
  'low_confidence',
  'missing_provider',
  'unusual_paid_marker',
  'missing_submission_date',
] as const;
export const reviewReason = z.enum(REVIEW_REASONS);
export type ReviewReason = z.infer<typeof reviewReason>;

export const person = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  displayName: z.string().min(1),
  excelSheetName: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  active: z.boolean(),
});
export type Person = z.infer<typeof person>;

export const provider = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  normalizedName: z.string().min(1),
  address: z.string().optional(),
  aliases: z.array(z.string()).default([]),
});
export type Provider = z.infer<typeof provider>;

export const claimSource = z.object({
  type: z.enum(['upload', 'import', 'manual']),
  sheet: z.string().optional(),
  row: z.number().int().positive().optional(),
  /** Hash of the original cells, part of the import idempotency key (IMPORT_SPEC.md). */
  rowHash: z.string().optional(),
  /** Year of the nearest year marker row. Keeps undated imported claims sortable (ADR-009). */
  yearMarker: z.number().int().optional(),
});

export const statusHistoryEntry = z.object({
  status: claimStatus,
  date: isoDate,
  note: z.string().optional(),
});

export const claim = z.object({
  id: z.string().min(1),
  personId: z.string().min(1),
  providerId: z.string().min(1).optional(),
  documentType,
  invoiceNumber: z.string(),
  invoiceNumberRaw: z.string(),
  invoiceDate: isoDate.optional(),
  amountCents: cents.optional(),
  currency: currency.default('EUR'),
  status: claimStatus,
  statusHistory: z.array(statusHistoryEntry),
  submittedDate: isoDate.optional(),
  batchId: z.string().optional(),
  reimbursedCents: cents.optional(),
  paidDate: isoDate.optional(),
  note: z.string().optional(),
  documentKey: z.string().optional(),
  extraction: z
    .object({
      pipelineVersion: z.string(),
      confidence: z.record(z.string(), z.number().min(0).max(1)),
      errorCode: z.string().optional(),
    })
    .optional(),
  needsReview: z.boolean(),
  reviewReasons: z.array(reviewReason),
  source: claimSource,
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type Claim = z.infer<typeof claim>;

export const payment = z.object({
  claimId: z.string().min(1),
  sequence: z.number().int().positive(),
  amountCents: cents.positive(),
  paidDate: isoDate.optional(),
  note: z.string().optional(),
});
export type Payment = z.infer<typeof payment>;

export const batch = z.object({
  id: z.string().min(1),
  submittedDate: isoDate,
  note: z.string().optional(),
});
export type Batch = z.infer<typeof batch>;

export const settings = z.object({
  overdueDays: z.number().int().min(1).max(365).default(30),
  digestRecipients: z.array(z.email()).default([]),
  /** 1 = Monday ... 7 = Sunday (ISO 8601). */
  digestWeekday: z.number().int().min(1).max(7).default(1),
  confidenceThreshold: z.number().min(0).max(1).default(0.8),
});
export type Settings = z.infer<typeof settings>;

export const importReportCategory = z.enum([
  'flagged',
  'ignored',
  'new_provider',
  'possible_duplicate',
  'amount_column_unconfirmed',
]);

/** One item per irregular row. Contains real data once filled, so it never goes into the repo. */
export const importReportItem = z.object({
  runId: z.string().min(1),
  sheet: z.string(),
  row: z.number().int().positive(),
  category: importReportCategory,
  originalCells: z.array(z.string()),
  reasons: z.array(z.string()),
  proposedCorrection: z.string().optional(),
});
export type ImportReportItem = z.infer<typeof importReportItem>;

/** Fields computed on read, never stored (DATA_MODEL.md). */
export const derived = z.object({
  daysSinceSubmission: z.number().int().optional(),
  isOverdue: z.boolean(),
  ownShareCents: cents.optional(),
});
export type Derived = z.infer<typeof derived>;

/** What the API returns for a claim. The web app validates responses with these. */
export const claimSummary = claim.extend(derived.shape);
export type ClaimSummary = z.infer<typeof claimSummary>;

export const claimDetail = claimSummary.extend({ possibleDuplicateOf: z.array(z.string()) });
export type ClaimDetail = z.infer<typeof claimDetail>;
