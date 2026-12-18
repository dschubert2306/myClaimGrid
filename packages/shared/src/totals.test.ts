import { describe, expect, it } from 'vitest';
import { addToTally, claimYear, emptyTally } from './totals';

const claim = (patch: Record<string, unknown>) =>
  ({ status: 'submitted', ...patch }) as Parameters<typeof addToTally>[1];

describe('addToTally', () => {
  it('ignores drafts', () => {
    expect(addToTally(emptyTally(), claim({ status: 'draft', amountCents: 1000 }))).toEqual(
      emptyTally(),
    );
  });

  it('counts an open claim with its open amount', () => {
    const t = addToTally(emptyTally(), claim({ amountCents: 20000 }));
    expect(t).toMatchObject({
      claimCount: 1,
      openCount: 1,
      invoicedCents: 20000,
      reimbursedCents: 0,
      openCents: 20000,
      ownShareCents: 0,
    });
  });

  it('subtracts a partial payment from the open amount and shows the own share so far', () => {
    const t = addToTally(
      emptyTally(),
      claim({ status: 'partially_paid', amountCents: 20000, reimbursedCents: 15000 }),
    );
    expect(t).toMatchObject({ openCount: 1, openCents: 5000, ownShareCents: 5000 });
  });

  it('counts a paid claim as closed and keeps the own share', () => {
    const t = addToTally(
      emptyTally(),
      claim({ status: 'paid', amountCents: 20000, reimbursedCents: 18000 }),
    );
    expect(t).toMatchObject({
      openCount: 0,
      openCents: 0,
      ownShareCents: 2000,
      reimbursedCents: 18000,
    });
  });

  it('keeps claims without an amount out of the money sums and counts them separately', () => {
    const t = addToTally(emptyTally(), claim({ status: 'paid' }));
    expect(t).toMatchObject({
      claimCount: 1,
      withoutAmountCount: 1,
      invoicedCents: 0,
      ownShareCents: 0,
    });
    const open = addToTally(emptyTally(), claim({}));
    expect(open).toMatchObject({ openCount: 1, withoutAmountCount: 1, openCents: 0 });
  });

  it('counts a rejected claim as invoiced and not open', () => {
    const t = addToTally(emptyTally(), claim({ status: 'rejected', amountCents: 5000 }));
    expect(t).toMatchObject({ invoicedCents: 5000, openCount: 0, openCents: 0 });
  });

  it('never reports a negative open amount after an overpayment', () => {
    const t = addToTally(
      emptyTally(),
      claim({ status: 'partially_paid', amountCents: 1000, reimbursedCents: 1500 }),
    );
    expect(t.openCents).toBe(0);
  });
});

describe('claimYear', () => {
  const source = { type: 'manual' as const };
  it('uses invoice date, then submission date, then the year marker', () => {
    expect(claimYear({ invoiceDate: '2025-12-31', submittedDate: '2026-01-02', source })).toBe(
      2025,
    );
    expect(claimYear({ submittedDate: '2026-01-02', source })).toBe(2026);
    expect(claimYear({ source: { type: 'import', yearMarker: 2024 } })).toBe(2024);
  });
  it('is 0 without any date', () => {
    expect(claimYear({ source })).toBe(0);
  });
  it('assigns claims to 2027 with no year-specific setup', () => {
    expect(claimYear({ invoiceDate: '2027-01-05', source })).toBe(2027);
    expect(claimYear({ submittedDate: '2027-12-31', source })).toBe(2027);
    expect(claimYear({ source: { type: 'import', yearMarker: 2027 } })).toBe(2027);
  });
});
