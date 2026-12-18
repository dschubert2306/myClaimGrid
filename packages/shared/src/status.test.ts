import { describe, expect, it } from 'vitest';
import type { Claim } from './schemas';
import { checkTransition, isOpenStatus, ownShareCents, statusAfterPayment } from './status';

type Base = Parameters<typeof checkTransition>[0]['claim'];

const base: Base = {
  status: 'draft',
  personId: 'anna',
  documentType: 'invoice',
  invoiceNumber: 'RE-107-26',
  amountCents: 20000,
  source: { type: 'manual' },
};

const claimIn = (patch: Partial<Base>): Base => ({ ...base, ...patch });
const check = (claim: Base, to: Claim['status'], extra: object = {}) =>
  checkTransition({ claim, to, ...extra });

describe('checkTransition', () => {
  it('allows the forward path', () => {
    expect(check(base, 'ready_to_submit')).toEqual({ ok: true });
    expect(
      check(claimIn({ status: 'ready_to_submit' }), 'submitted', { submittedDate: '2026-03-02' }),
    ).toEqual({ ok: true });
    expect(check(claimIn({ status: 'submitted' }), 'rejected')).toEqual({ ok: true });
  });

  it('requires person, number and amount before an invoice is ready', () => {
    expect(check(claimIn({ invoiceNumber: ' ' }), 'ready_to_submit')).toEqual({
      ok: false,
      error: 'missing_invoice_number',
    });
    expect(check(claimIn({ amountCents: undefined }), 'ready_to_submit')).toEqual({
      ok: false,
      error: 'missing_amount',
    });
    expect(check(claimIn({ personId: '' }), 'ready_to_submit')).toEqual({
      ok: false,
      error: 'missing_person',
    });
  });

  it('exempts prescriptions from number and amount', () => {
    const rx = claimIn({ documentType: 'prescription', invoiceNumber: '', amountCents: undefined });
    expect(check(rx, 'ready_to_submit')).toEqual({ ok: true });
  });

  it('requires a submission date', () => {
    expect(check(claimIn({ status: 'ready_to_submit' }), 'submitted')).toEqual({
      ok: false,
      error: 'missing_submitted_date',
    });
  });

  it('validates partial payments against the invoice amount', () => {
    const submitted = claimIn({ status: 'submitted' });
    expect(check(submitted, 'partially_paid', { reimbursedCents: 5000 })).toEqual({ ok: true });
    expect(check(submitted, 'partially_paid', { reimbursedCents: 20000 })).toEqual({
      ok: false,
      error: 'invalid_partial_payment',
    });
    expect(check(submitted, 'partially_paid')).toEqual({
      ok: false,
      error: 'missing_reimbursed_amount',
    });
  });

  it('requires a reimbursed amount for paid, except for imported history', () => {
    const submitted = claimIn({ status: 'submitted' });
    expect(check(submitted, 'paid')).toEqual({ ok: false, error: 'missing_reimbursed_amount' });
    expect(check(claimIn({ status: 'submitted', source: { type: 'import' } }), 'paid')).toEqual({
      ok: true,
    });
  });

  it('blocks skipping and backward moves without a correction', () => {
    expect(check(base, 'submitted')).toEqual({ ok: false, error: 'correction_required' });
    expect(check(claimIn({ status: 'paid', reimbursedCents: 100 }), 'submitted')).toEqual({
      ok: false,
      error: 'correction_required',
    });
    expect(check(claimIn({ status: 'rejected' }), 'submitted')).toEqual({
      ok: false,
      error: 'correction_required',
    });
    expect(check(base, 'draft')).toEqual({ ok: false, error: 'not_allowed' });
  });

  it('allows backward moves and reopening with a correction', () => {
    expect(
      check(claimIn({ status: 'rejected' }), 'submitted', {
        correction: true,
        submittedDate: '2026-03-02',
      }),
    ).toEqual({ ok: true });
    expect(
      check(
        claimIn({ status: 'paid', reimbursedCents: 100, submittedDate: '2026-03-02' }),
        'submitted',
        { correction: true },
      ),
    ).toEqual({ ok: true });
  });
});

describe('derived values', () => {
  it('chooses partially_paid below the amount and paid otherwise', () => {
    expect(statusAfterPayment(20000, 5000)).toBe('partially_paid');
    expect(statusAfterPayment(20000, 20000)).toBe('paid');
    expect(statusAfterPayment(20000, 21000)).toBe('paid');
    expect(statusAfterPayment(undefined, 5000)).toBe('paid');
  });

  it('computes own share only with both amounts', () => {
    expect(ownShareCents({ amountCents: 20000, reimbursedCents: 15000 })).toBe(5000);
    expect(ownShareCents({ amountCents: 20000 })).toBeUndefined();
    expect(ownShareCents({ reimbursedCents: 100 })).toBeUndefined();
  });

  it('treats only submitted and partially paid as open', () => {
    expect(isOpenStatus('submitted')).toBe(true);
    expect(isOpenStatus('partially_paid')).toBe(true);
    expect(isOpenStatus('paid')).toBe(false);
    expect(isOpenStatus('ready_to_submit')).toBe(false);
  });
});
