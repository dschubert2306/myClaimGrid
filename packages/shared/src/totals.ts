import { z } from "zod";
import { effectiveDate } from "./keys";
import { cents } from "./schemas";
import type { Claim } from "./schemas";
import { isOpenStatus, ownShareCents } from "./status";

/**
 * Totals over a group of claims (FR8). Drafts are not counted, they are not confirmed yet.
 * Imported history has no invoice amounts (ADR-011), so those claims are counted in
 * `withoutAmountCount` and contribute nothing to the money sums. All amounts are in the claim
 * currency, which is EUR for every claim today.
 */
export const tally = z.object({
  claimCount: z.number().int(),
  openCount: z.number().int(),
  /** Claims without an invoice amount, not part of `invoicedCents`. */
  withoutAmountCount: z.number().int(),
  invoicedCents: cents,
  reimbursedCents: cents,
  /** Sum over claims where invoice amount and reimbursement are both known. */
  ownShareCents: cents,
  /** Invoice amount minus reimbursement of open claims that have an amount. */
  openCents: cents,
});
export type Tally = z.infer<typeof tally>;

export const personYearTotals = tally.extend({
  personId: z.string(),
  /** 0 when a claim has no usable date at all. */
  year: z.number().int(),
});
export type PersonYearTotals = z.infer<typeof personYearTotals>;

export const providerTotals = tally.extend({
  /** Absent for claims without a provider. */
  providerId: z.string().optional(),
});
export type ProviderTotals = z.infer<typeof providerTotals>;

export const emptyTally = (): Tally => ({
  claimCount: 0,
  openCount: 0,
  withoutAmountCount: 0,
  invoicedCents: 0,
  reimbursedCents: 0,
  ownShareCents: 0,
  openCents: 0,
});

type TallyInput = Pick<Claim, "status" | "amountCents" | "reimbursedCents">;

/** Adds one claim to a tally. Returns the same object for easy folding. */
export function addToTally(total: Tally, claim: TallyInput): Tally {
  if (claim.status === "draft") return total;
  total.claimCount += 1;
  const open = isOpenStatus(claim.status);
  if (open) total.openCount += 1;
  if (claim.amountCents === undefined) {
    total.withoutAmountCount += 1;
  } else {
    total.invoicedCents += claim.amountCents;
    if (open) total.openCents += Math.max(0, claim.amountCents - (claim.reimbursedCents ?? 0));
  }
  total.reimbursedCents += claim.reimbursedCents ?? 0;
  total.ownShareCents += ownShareCents(claim) ?? 0;
  return total;
}

/** Calendar year a claim belongs to for totals: the year of its sort date, 0 if it has none. */
export function claimYear(claim: Pick<Claim, "invoiceDate" | "submittedDate" | "source">): number {
  return Number(
    effectiveDate({
      invoiceDate: claim.invoiceDate,
      submittedDate: claim.submittedDate,
      yearMarker: claim.source.yearMarker,
    }).slice(0, 4),
  );
}
