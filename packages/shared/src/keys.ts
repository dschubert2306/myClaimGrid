import { isIsoDate } from './dates';
import type { Claim, ClaimStatus } from './schemas';

/**
 * DynamoDB key builders (DATA_MODEL.md, ADR-009). One place for every key so the API and the
 * importer cannot drift apart.
 */

export const NO_DATE = '0000-00-00';

export const keys = {
  claim: (id: string) => ({ PK: `CLAIM#${id}`, SK: 'META' }),
  payment: (claimId: string, paidDate: string | undefined, sequence: number) => ({
    PK: `CLAIM#${claimId}`,
    SK: `PAYMENT#${paidDate ?? NO_DATE}#${sequence.toString().padStart(4, '0')}`,
  }),
  person: (id: string) => ({ PK: `PERSON#${id}`, SK: 'META' }),
  provider: (id: string) => ({ PK: `PROVIDER#${id}`, SK: 'META' }),
  batch: (id: string) => ({ PK: `BATCH#${id}`, SK: 'META' }),
  importRow: (runId: string, sheet: string, row: number, category: string) => ({
    PK: `IMPORT#${runId}`,
    SK: `ROW#${sheet}#${row.toString().padStart(5, '0')}#${category}`,
  }),
  settings: () => ({ PK: 'SETTINGS', SK: 'META' }),
};

export type EntityKind = 'PERSON' | 'PROVIDER' | 'BATCH';

/**
 * Index attributes that make persons, providers and batches listable without a scan. They share
 * GSI1 with the claims of a person, which is possible because the partition key values differ
 * (`ENTITY#PROVIDER` vs `PERSON#<id>`). Providers sort by normalized name (pattern 5).
 */
export function entityIndexKeys(kind: EntityKind, sortValue: string): Record<string, string> {
  return { GSI1PK: `ENTITY#${kind}`, GSI1SK: sortValue };
}

export interface EffectiveDateInput {
  invoiceDate?: string | undefined;
  submittedDate?: string | undefined;
  /** Year taken from the nearest year marker row of an imported sheet. */
  yearMarker?: number | undefined;
}

/** Sort date of a claim: invoice date, else submission date, else the year marker, else none. */
export function effectiveDate(input: EffectiveDateInput): string {
  if (input.invoiceDate && isIsoDate(input.invoiceDate)) return input.invoiceDate;
  if (input.submittedDate && isIsoDate(input.submittedDate)) return input.submittedDate;
  if (input.yearMarker !== undefined)
    return `${input.yearMarker.toString().padStart(4, '0')}-01-01`;
  return NO_DATE;
}

export interface ClaimIndexInput extends EffectiveDateInput {
  id: string;
  personId: string;
  status: ClaimStatus;
  providerId?: string | undefined;
  invoiceNumber: string;
  batchId?: string | undefined;
}

/** Attributes written on a claim item so that GSI1 to GSI4 can serve the access patterns. */
export function claimIndexKeys(c: ClaimIndexInput): Record<string, string> {
  const effective = effectiveDate(c);
  const attrs: Record<string, string> = {
    GSI1PK: `PERSON#${c.personId}`,
    GSI1SK: `${effective}#${c.id}`,
    GSI2PK: `STATUS#${c.status}`,
    GSI2SK: `${c.submittedDate ?? c.invoiceDate ?? NO_DATE}#${c.id}`,
  };
  // Duplicate detection needs both a provider and a number (pattern 4).
  if (c.providerId && c.invoiceNumber !== '') {
    attrs.GSI3PK = `DUP#${c.providerId}#${c.invoiceNumber}`;
    attrs.GSI3SK = c.id;
  }
  if (c.batchId) {
    attrs.GSI4PK = `BATCH#${c.batchId}`;
    attrs.GSI4SK = c.id;
  }
  return attrs;
}

/** Sort key bounds for "claims of one year" on GSI1. */
export function yearRange(year: number): { from: string; to: string } {
  const y = year.toString().padStart(4, '0');
  return { from: `${y}-01-01`, to: `${y}-12-31~` };
}

/** Provider names are matched in lower case with collapsed whitespace and no punctuation noise. */
export function normalizeProviderName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[.,;:()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Primary and index keys of a claim item. The API and the importer both use this. */
export function claimItemKeys(claim: Claim): Record<string, string> {
  return {
    ...keys.claim(claim.id),
    ...claimIndexKeys({
      id: claim.id,
      personId: claim.personId,
      status: claim.status,
      providerId: claim.providerId,
      invoiceNumber: claim.invoiceNumber,
      batchId: claim.batchId,
      invoiceDate: claim.invoiceDate,
      submittedDate: claim.submittedDate,
      yearMarker: claim.source.yearMarker,
    }),
  };
}
