/**
 * Date helpers. Dates are ISO 8601 strings (YYYY-MM-DD), timestamps are UTC.
 * All arithmetic is done in UTC so the machine time zone never changes a result.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const GERMAN_DATE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/;
const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;

/** First plausible year for imported dates (IMPORT_SPEC.md). */
export const MIN_PLAUSIBLE_YEAR = 2020;

function isRealDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function pad(n: number, width: number): string {
  return n.toString().padStart(width, '0');
}

export function isIsoDate(value: string): boolean {
  const m = ISO_DATE.exec(value);
  return m !== null && isRealDate(Number(m[1]), Number(m[2]), Number(m[3]));
}

/** Parses "DD.MM.YYYY" (day and month may have one digit). Returns null for anything else. */
export function parseGermanDate(text: string): string | null {
  const m = GERMAN_DATE.exec(text.trim());
  if (!m) return null;
  const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return isRealDate(year, month, day) ? `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}` : null;
}

/** Converts an Excel serial number (epoch 1899-12-30) to an ISO date. The time part is dropped. */
export function excelSerialToIso(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
  const d = new Date(EXCEL_EPOCH_UTC + Math.floor(serial) * DAY_MS);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1, 2)}-${pad(d.getUTCDate(), 2)}`;
}

/** "2026-03-02" to "02.03.2026". Throws for a value that is not an ISO date. */
export function formatGermanDate(iso: string): string {
  const m = ISO_DATE.exec(iso);
  if (!m || !isIsoDate(iso)) throw new RangeError('not an ISO date');
  return `${m[3]}.${m[2]}.${m[1]}`;
}

export function yearOf(iso: string): number {
  if (!isIsoDate(iso)) throw new RangeError('not an ISO date');
  return Number(iso.slice(0, 4));
}

/** Today in UTC as an ISO date. Callers pass it in tests instead of reading the clock. */
export function todayIso(now: Date = new Date()): string {
  return `${pad(now.getUTCFullYear(), 4)}-${pad(now.getUTCMonth() + 1, 2)}-${pad(now.getUTCDate(), 2)}`;
}

/**
 * Plausibility of a submission or payment date. A date is plausible if its year is at least
 * MIN_PLAUSIBLE_YEAR and it is not in the future. Detects patterns such as a year typed as 2027
 * in the middle of 2026 rows by rule, not by a list of known values (ADR-016).
 */
export function isPlausibleDate(iso: string, today: string): boolean {
  return isIsoDate(iso) && yearOf(iso) >= MIN_PLAUSIBLE_YEAR && iso <= today;
}

/** Whole days from `from` to `to`, both ISO dates. Negative if `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  if (!isIsoDate(from) || !isIsoDate(to)) throw new RangeError('not an ISO date');
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}
