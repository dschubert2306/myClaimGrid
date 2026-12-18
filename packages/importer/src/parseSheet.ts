import { createHash } from 'node:crypto';
import {
  eurosToCents,
  excelSerialToIso,
  formatGermanDate,
  isIsoDate,
  isPlausibleDate,
  parseGermanDate,
  yearOf,
  type ReviewReason,
} from '@claimgrid/shared';
import {
  StructureError,
  type CellValue,
  type DraftClaim,
  type RawSheet,
  type ReportEntry,
  type SheetResult,
} from './types';

const [COL_DATE, COL_NUMBER, COL_PROVIDER, COL_SUBMITTED, COL_PAID, COL_EXTRA] = [0, 1, 2, 3, 4, 5];

type DateRead =
  | { kind: 'none' }
  | { kind: 'ok'; iso: string }
  | {
      kind: 'bad';
      reason: 'date_unparseable' | 'date_implausible';
      raw: string;
      proposed?: string;
    };

interface Context {
  today: string;
  /** Year of the last plausible date or year marker, used to propose corrections. */
  neighborYear?: number;
  yearMarker?: number;
}

function text(cell: CellValue | undefined): string | undefined {
  if (cell === null || cell === undefined) return undefined;
  const value = (typeof cell === 'number' ? String(cell) : cell).trim();
  return value === '' ? undefined : value;
}

function propose(
  day: number,
  month: number,
  year: number | undefined,
  today: string,
): string | undefined {
  if (year === undefined) return undefined;
  const iso = `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
  return isIsoDate(iso) && isPlausibleDate(iso, today) ? formatGermanDate(iso) : undefined;
}

/** Reads a date cell. Never repairs a date, only proposes a correction for the report. */
function readDate(cell: CellValue | undefined, ctx: Context): DateRead {
  if (cell === null || cell === undefined || (typeof cell === 'string' && cell.trim() === '')) {
    return { kind: 'none' };
  }
  const raw = String(cell);
  if (typeof cell === 'number') {
    const iso = excelSerialToIso(cell);
    if (iso === null) return { kind: 'bad', reason: 'date_unparseable', raw };
    if (!isPlausibleDate(iso, ctx.today)) {
      const proposed = propose(
        Number(iso.slice(8)),
        Number(iso.slice(5, 7)),
        ctx.neighborYear,
        ctx.today,
      );
      return { kind: 'bad', reason: 'date_implausible', raw, ...(proposed ? { proposed } : {}) };
    }
    ctx.neighborYear = yearOf(iso);
    return { kind: 'ok', iso };
  }
  const iso = parseGermanDate(cell);
  if (iso === null) {
    // Malformed year such as "02.03.296": keep day and month for the proposal only.
    const parts = /^(\d{1,2})\.(\d{1,2})\.\d*$/.exec(cell.trim());
    const proposed = parts
      ? propose(Number(parts[1]), Number(parts[2]), ctx.neighborYear, ctx.today)
      : undefined;
    return { kind: 'bad', reason: 'date_unparseable', raw, ...(proposed ? { proposed } : {}) };
  }
  if (!isPlausibleDate(iso, ctx.today)) {
    const proposed = propose(
      Number(iso.slice(8)),
      Number(iso.slice(5, 7)),
      ctx.neighborYear,
      ctx.today,
    );
    return { kind: 'bad', reason: 'date_implausible', raw, ...(proposed ? { proposed } : {}) };
  }
  ctx.neighborYear = yearOf(iso);
  return { kind: 'ok', iso };
}

function isYearMarker(cells: readonly CellValue[]): number | undefined {
  const [first, ...rest] = cells;
  if (rest.some((c) => text(c) !== undefined)) return undefined;
  const value = text(first);
  if (value === undefined || !/^\d{4}$/.test(value)) return undefined;
  const year = Number(value);
  return year >= 2000 && year <= 2100 ? year : undefined;
}

function findHeader(sheet: RawSheet): number {
  const index = sheet.rows.findIndex((row, i) => {
    if (i > 5) return false;
    const c = (n: number) => (text(row.cells[n]) ?? '').toLowerCase();
    return (
      c(COL_PROVIDER).includes('arzt') &&
      c(COL_SUBMITTED).includes('eingereicht') &&
      c(COL_PAID).includes('bezahlt')
    );
  });
  if (index === -1) throw new StructureError('header_not_found');
  return index;
}

const rowHash = (raw: readonly string[]): string =>
  createHash('sha256').update(JSON.stringify(raw)).digest('hex').slice(0, 16);

/**
 * Parses one person sheet (IMPORT_SPEC.md): classifies rows, reads dates, derives status.
 * Pure function: no I/O, the clock is passed in.
 */
export function parseSheet(sheet: RawSheet, today: string): SheetResult {
  const headerIndex = findHeader(sheet);
  const result: SheetResult = {
    claims: [],
    report: [],
    counts: { rowsRead: 0, empty: 0, yearMarkers: 0, ignored: 0, claims: 0 },
  };
  const ctx: Context = { today };

  for (const row of sheet.rows.slice(headerIndex + 1)) {
    result.counts.rowsRead += 1;
    const cells = row.cells;
    if (cells.every((c) => text(c) === undefined)) {
      result.counts.empty += 1;
      continue;
    }
    const marker = isYearMarker(cells);
    if (marker !== undefined) {
      ctx.yearMarker = marker;
      ctx.neighborYear = marker;
      result.counts.yearMarkers += 1;
      continue;
    }

    const invoiceNumberRaw = text(cells[COL_NUMBER]);
    const providerNameRaw = text(cells[COL_PROVIDER]);
    if (invoiceNumberRaw === undefined && providerNameRaw === undefined) {
      result.counts.ignored += 1;
      result.report.push({
        sheet: sheet.name,
        row: row.row,
        category: 'ignored',
        originalCells: [...row.raw],
        reasons: ['no_invoice_number_and_no_provider'],
      });
      continue;
    }

    const reasons = new Set<ReviewReason>();
    const proposals: string[] = [];
    const notes: string[] = [];
    const flagDate = (label: string, read: Extract<DateRead, { kind: 'bad' }>) => {
      reasons.add(read.reason);
      proposals.push(
        read.proposed
          ? `${label}: ${read.raw} -> ${read.proposed}`
          : `${label}: ${read.raw} (no proposal)`,
      );
    };

    // Column 1: submission date.
    const dateRead = readDate(cells[COL_DATE], ctx);
    let columnDate: string | undefined;
    if (dateRead.kind === 'ok') columnDate = dateRead.iso;
    if (dateRead.kind === 'bad') flagDate('date', dateRead);

    // Column 4: submitted marker.
    const submittedText = text(cells[COL_SUBMITTED]);
    let submittedDate = columnDate;
    let hasSubmittedMarker = false;
    if (submittedText === undefined) {
      reasons.add('no_submitted_marker');
    } else if (/^x$/i.test(submittedText)) {
      hasSubmittedMarker = true;
    } else {
      const bracket = /^x\s*\((.+)\)$/i.exec(submittedText);
      if (bracket?.[1]) {
        hasSubmittedMarker = true;
        const read = readDate(bracket[1], ctx);
        if (read.kind === 'ok') submittedDate = read.iso;
        else if (read.kind === 'bad') flagDate('submitted', read);
      } else {
        notes.push(submittedText);
        reasons.add('unusual_submitted_marker');
      }
    }

    // Column 5: paid.
    const paidCell = cells[COL_PAID];
    const paidText = text(paidCell);
    let paymentRecorded = false;
    let paidDate: string | undefined;
    if (paidText !== undefined) {
      if (/^x$/i.test(paidText)) {
        paymentRecorded = true;
      } else if (typeof paidCell === 'number' || /^\d{1,2}\.\d{1,2}\.\d*$/.test(paidText)) {
        paymentRecorded = true;
        const read = readDate(paidCell, ctx);
        if (read.kind === 'ok') paidDate = read.iso;
        else if (read.kind === 'bad') flagDate('paid', read);
      } else {
        notes.push(paidText);
        reasons.add('unusual_paid_marker');
      }
    }

    // Column 6: unlabeled amount (ADR-005) or free text such as an advance payment.
    const extra = cells[COL_EXTRA];
    let reimbursedCents: number | undefined;
    let amountColumn = false;
    if (typeof extra === 'number') {
      const cents = eurosToCents(extra);
      if (cents === null) {
        notes.push(String(extra));
        reasons.add('amount_column_unconfirmed');
      } else {
        reimbursedCents = cents;
        reasons.add('amount_column_unconfirmed');
        amountColumn = true;
      }
    } else if (text(extra) !== undefined) {
      notes.push(text(extra) ?? '');
    }

    // Status derivation: payment, then submission, otherwise ready with review.
    let status: DraftClaim['status'];
    if (paymentRecorded) status = 'paid';
    else if (hasSubmittedMarker || columnDate !== undefined || submittedDate !== undefined)
      status = 'submitted';
    else status = 'ready_to_submit';
    if (status !== 'ready_to_submit' && submittedDate === undefined && paidDate === undefined) {
      reasons.add('missing_submission_date');
    }

    const documentType = invoiceNumberRaw === undefined ? 'prescription' : 'invoice';
    if (documentType === 'prescription') reasons.add('prescription_without_number');
    if (providerNameRaw === undefined) reasons.add('missing_provider');

    const draft: DraftClaim = {
      sheet: sheet.name,
      row: row.row,
      rowHash: rowHash(row.raw),
      raw: [...row.raw],
      documentType,
      invoiceNumberRaw: invoiceNumberRaw ?? '',
      ...(providerNameRaw === undefined ? {} : { providerNameRaw }),
      ...(submittedDate === undefined ? {} : { submittedDate }),
      ...(paidDate === undefined ? {} : { paidDate }),
      status,
      ...(reimbursedCents === undefined ? {} : { reimbursedCents }),
      ...(notes.length === 0 ? {} : { note: notes.join('; ') }),
      reviewReasons: [...reasons],
      ...(ctx.yearMarker === undefined ? {} : { yearMarker: ctx.yearMarker }),
      proposals,
    };
    result.claims.push(draft);
    result.counts.claims += 1;

    if (reasons.size > 0) {
      const entry: ReportEntry = {
        sheet: sheet.name,
        row: row.row,
        category: 'flagged',
        originalCells: [...row.raw],
        reasons: [...reasons],
        ...(proposals.length === 0 ? {} : { proposedCorrection: proposals.join('; ') }),
      };
      result.report.push(entry);
    }
    if (amountColumn) {
      result.report.push({
        sheet: sheet.name,
        row: row.row,
        category: 'amount_column_unconfirmed',
        originalCells: [...row.raw],
        reasons: ['amount_column_unconfirmed'],
      });
    }
  }
  return result;
}
