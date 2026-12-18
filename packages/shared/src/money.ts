/**
 * Money helpers. Amounts are integer cents everywhere (ADR-003). Floats only appear at the
 * boundary of a spreadsheet cell and are validated before conversion.
 */

const NBSP = ' ';

/** Matches "1.234,56", "1234,56", "212,5", "212", "-12,00", optionally with a currency marker. */
const GERMAN_AMOUNT = /^(-)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/;
/** Matches "1234.56", "1234.5", "1234", "-12.00". No thousands separators. */
const DECIMAL_AMOUNT = /^(-)?(\d+)(?:\.(\d{1,2}))?$/;

function toCents(sign: string | undefined, whole: string, fraction: string | undefined): number {
  const cents = Number(whole) * 100 + Number((fraction ?? '').padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(cents)) return Number.NaN;
  return sign === '-' ? -cents : cents;
}

function stripCurrency(input: string): string {
  return input
    .replace(/\u00a0/g, ' ')
    .trim()
    .replace(/\s*(€|EUR)$/i, '')
    .replace(/^(€|EUR)\s*/i, '')
    .trim();
}

/** Parses German notation ("1.234,56 €") to cents. Returns null if the text is not an amount. */
export function parseGermanAmount(input: string): number | null {
  const match = GERMAN_AMOUNT.exec(stripCurrency(input));
  if (!match?.[2]) return null;
  const cents = toCents(match[1], match[2].replaceAll('.', ''), match[3]);
  return Number.isNaN(cents) ? null : cents;
}

/**
 * Parses a decimal string with a dot ("1234.56"), the format the structuring step returns
 * (EXTRACTION_SPEC.md). The model never converts to cents, this helper does.
 */
export function parseDecimalAmount(input: string): number | null {
  const match = DECIMAL_AMOUNT.exec(input.trim());
  if (!match?.[2]) return null;
  const cents = toCents(match[1], match[2], match[3]);
  return Number.isNaN(cents) ? null : cents;
}

/**
 * Converts a numeric spreadsheet cell (euros) to cents. Rejects values with more than two
 * decimals instead of rounding them, so a malformed cell surfaces in the import report.
 */
export function eurosToCents(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const scaled = value * 100;
  const rounded = Math.round(scaled);
  if (Math.abs(scaled - rounded) > 1e-6) return null;
  return Number.isSafeInteger(rounded) ? rounded : null;
}

/** Formats cents as "1.234,56 €" with a no-break space before the sign. Only EUR is formatted. */
export function formatEuro(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new RangeError('cents must be a safe integer');
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.trunc(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const fraction = (abs % 100).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole},${fraction}${NBSP}€`;
}

/** Shown for a missing amount. The design system uses an en dash, never an empty cell. */
export const MISSING_VALUE = '–';
