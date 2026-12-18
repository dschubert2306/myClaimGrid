import { describe, expect, it } from 'vitest';
import { claim, importReportItem, isoDate, person, settings } from './schemas';

const valid = {
  id: '01J0000000000000000000000A',
  personId: 'anna',
  providerId: 'p1',
  documentType: 'invoice',
  invoiceNumber: 'RE-107-26',
  invoiceNumberRaw: 'Re 107-26.pdf',
  status: 'submitted',
  statusHistory: [{ status: 'submitted', date: '2026-03-02' }],
  needsReview: false,
  reviewReasons: [],
  source: { type: 'import', sheet: 'Sheet1', row: 7 },
  createdAt: '2026-03-02T10:00:00Z',
  updatedAt: '2026-03-02T10:00:00Z',
};

describe('schemas', () => {
  it('accepts a valid claim and defaults the currency', () => {
    const parsed = claim.parse(valid);
    expect(parsed.currency).toBe('EUR');
  });

  it('rejects float amounts and impossible dates', () => {
    expect(claim.safeParse({ ...valid, amountCents: 12.5 }).success).toBe(false);
    expect(claim.safeParse({ ...valid, submittedDate: '2026-02-30' }).success).toBe(false);
    expect(isoDate.safeParse('02.03.2026').success).toBe(false);
  });

  it('rejects unknown statuses and review reasons', () => {
    expect(claim.safeParse({ ...valid, status: 'done' }).success).toBe(false);
    expect(claim.safeParse({ ...valid, reviewReasons: ['because'] }).success).toBe(false);
  });

  it('applies settings defaults', () => {
    expect(settings.parse({})).toEqual({
      overdueDays: 30,
      digestRecipients: [],
      digestWeekday: 1,
      confidenceThreshold: 0.8,
    });
    expect(settings.safeParse({ digestWeekday: 8 }).success).toBe(false);
    expect(settings.safeParse({ digestRecipients: ['not-an-email'] }).success).toBe(false);
  });

  it('validates persons and report items', () => {
    expect(
      person.safeParse({ id: 'Anna M', displayName: 'x', excelSheetName: 's', active: true })
        .success,
    ).toBe(false);
    expect(
      importReportItem.safeParse({
        runId: 'r',
        sheet: 's',
        row: 3,
        category: 'flagged',
        originalCells: ['a'],
        reasons: ['date_unparseable'],
      }).success,
    ).toBe(true);
  });
});
