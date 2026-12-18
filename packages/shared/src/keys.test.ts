import { describe, expect, it } from 'vitest';
import {
  claimIndexKeys,
  claimItemKeys,
  effectiveDate,
  entityIndexKeys,
  keys,
  NO_DATE,
  normalizeProviderName,
  yearRange,
} from './keys';

describe('effectiveDate', () => {
  it('prefers invoice date, then submission date, then year marker', () => {
    expect(
      effectiveDate({ invoiceDate: '2026-01-05', submittedDate: '2026-01-09', yearMarker: 2026 }),
    ).toBe('2026-01-05');
    expect(effectiveDate({ submittedDate: '2026-01-09', yearMarker: 2026 })).toBe('2026-01-09');
    expect(effectiveDate({ yearMarker: 2025 })).toBe('2025-01-01');
    expect(effectiveDate({})).toBe(NO_DATE);
  });
});

describe('claimIndexKeys', () => {
  const claim = {
    id: 'C1',
    personId: 'anna',
    status: 'submitted' as const,
    providerId: 'P1',
    invoiceNumber: 'RE-1',
    submittedDate: '2026-02-01',
  };

  it('builds all four indexes', () => {
    expect(claimIndexKeys({ ...claim, batchId: 'B1' })).toEqual({
      GSI1PK: 'PERSON#anna',
      GSI1SK: '2026-02-01#C1',
      GSI2PK: 'STATUS#submitted',
      GSI2SK: '2026-02-01#C1',
      GSI3PK: 'DUP#P1#RE-1',
      GSI3SK: 'C1',
      GSI4PK: 'BATCH#B1',
      GSI4SK: 'C1',
    });
  });

  it('omits duplicate and batch keys without provider, number or batch', () => {
    const attrs = claimIndexKeys({ ...claim, providerId: undefined, invoiceNumber: '' });
    expect(attrs).not.toHaveProperty('GSI3PK');
    expect(attrs).not.toHaveProperty('GSI4PK');
  });

  it('keeps undated claims queryable', () => {
    expect(
      claimIndexKeys({ id: 'C2', personId: 'anna', status: 'draft', invoiceNumber: '' }).GSI1SK,
    ).toBe(`${NO_DATE}#C2`);
  });
});

describe('key helpers', () => {
  it('builds item keys', () => {
    expect(keys.claim('C1')).toEqual({ PK: 'CLAIM#C1', SK: 'META' });
    expect(keys.payment('C1', '2026-03-02', 2).SK).toBe('PAYMENT#2026-03-02#0002');
    expect(keys.importRow('R1', 'Sheet', 7, 'flagged').SK).toBe('ROW#Sheet#00007#flagged');
  });

  it('bounds a year range so every date of the year sorts inside it', () => {
    const { from, to } = yearRange(2026);
    for (const key of ['2026-01-01#C1', '2026-12-31#ZZZ']) {
      expect(key >= from && key <= to).toBe(true);
    }
    expect('2027-01-01#C1' <= to).toBe(false);
    expect('2025-12-31#C1' >= from).toBe(false);
  });

  it('bounds the 2027 range without catching 2026 or 2028 claims', () => {
    const { from, to } = yearRange(2027);
    for (const key of ['2027-01-01#C1', '2027-12-31#ZZZ']) {
      expect(key >= from && key <= to).toBe(true);
    }
    expect('2026-12-31#ZZZ' >= from).toBe(false);
    expect('2028-01-01#C1' <= to).toBe(false);
  });

  it('makes providers listable through GSI1 without clashing with person claims', () => {
    expect(entityIndexKeys('PROVIDER', 'dr muster')).toEqual({
      GSI1PK: 'ENTITY#PROVIDER',
      GSI1SK: 'dr muster',
    });
    expect(entityIndexKeys('PERSON', 'anna').GSI1PK).not.toBe(
      claimIndexKeys({ id: 'C', personId: 'anna', status: 'draft', invoiceNumber: '' }).GSI1PK,
    );
  });

  it('normalizes provider names', () => {
    expect(normalizeProviderName('  Dr.  Muster, Praxis ')).toBe('dr muster praxis');
  });
});

describe('claimItemKeys', () => {
  it('uses the year marker of an imported claim without any date', () => {
    const keysOf = claimItemKeys({
      id: 'C9',
      personId: 'anna',
      status: 'submitted',
      invoiceNumber: '',
      source: { type: 'import', yearMarker: 2025 },
    } as unknown as Parameters<typeof claimItemKeys>[0]);
    expect(keysOf.PK).toBe('CLAIM#C9');
    expect(keysOf.GSI1SK).toBe('2025-01-01#C9');
  });
});
