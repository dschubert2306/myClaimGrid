import type { Claim, ClaimStatus } from "./schemas";

/**
 * Status lifecycle (DATA_MODEL.md):
 *
 *   draft -> ready_to_submit -> submitted -> partially_paid -> paid
 *                                   |               |
 *                                   v               v
 *                                rejected        rejected
 *
 * Backward moves and reopening a rejected claim need an explicit correction.
 */
const FORWARD: Readonly<Record<ClaimStatus, readonly ClaimStatus[]>> = {
  draft: ["ready_to_submit"],
  ready_to_submit: ["submitted"],
  submitted: ["partially_paid", "paid", "rejected"],
  partially_paid: ["paid", "rejected"],
  paid: [],
  rejected: [],
};

export type TransitionError =
  | "not_allowed"
  | "correction_required"
  | "missing_person"
  | "missing_invoice_number"
  | "missing_amount"
  | "missing_submitted_date"
  | "missing_reimbursed_amount"
  | "invalid_partial_payment";

export type TransitionCheck = { ok: true } | { ok: false; error: TransitionError };

export interface TransitionInput {
  claim: Pick<
    Claim,
    | "status"
    | "personId"
    | "documentType"
    | "invoiceNumber"
    | "amountCents"
    | "submittedDate"
    | "reimbursedCents"
    | "source"
  >;
  to: ClaimStatus;
  /** Submission date supplied with the request, for a move to `submitted`. */
  submittedDate?: string | undefined;
  /** Reimbursed total after this change, for a move to a paid status. */
  reimbursedCents?: number | undefined;
  /** Explicit "correct status" action. Allows backward moves and reopening. */
  correction?: boolean | undefined;
}

const fail = (error: TransitionError): TransitionCheck => ({ ok: false, error });

export function checkTransition(input: TransitionInput): TransitionCheck {
  const { claim, to, correction = false } = input;
  const forward = FORWARD[claim.status].includes(to);
  if (!forward && !correction) {
    return fail(claim.status === to ? "not_allowed" : "correction_required");
  }
  if (claim.status === to && !correction) return fail("not_allowed");

  switch (to) {
    case "ready_to_submit": {
      if (!claim.personId) return fail("missing_person");
      // Prescriptions have no invoice number or amount, so they are exempt (ADR-008).
      if (claim.documentType === "invoice") {
        if (claim.invoiceNumber.trim() === "") return fail("missing_invoice_number");
        if (claim.amountCents === undefined) return fail("missing_amount");
      }
      return { ok: true };
    }
    case "submitted":
      return (input.submittedDate ?? claim.submittedDate)
        ? { ok: true }
        : fail("missing_submitted_date");
    case "partially_paid": {
      const reimbursed = input.reimbursedCents ?? claim.reimbursedCents;
      if (reimbursed === undefined || reimbursed <= 0) return fail("missing_reimbursed_amount");
      if (claim.amountCents !== undefined && reimbursed >= claim.amountCents) {
        return fail("invalid_partial_payment");
      }
      return { ok: true };
    }
    case "paid": {
      const reimbursed = input.reimbursedCents ?? claim.reimbursedCents;
      // Imported history may be paid without an amount (ADR-010).
      if (reimbursed === undefined && claim.source.type !== "import") {
        return fail("missing_reimbursed_amount");
      }
      return { ok: true };
    }
    default:
      return { ok: true };
  }
}

/** Status after a payment is recorded: partial below the invoice amount, paid otherwise. */
export function statusAfterPayment(
  amountCents: number | undefined,
  reimbursedTotalCents: number,
): "partially_paid" | "paid" {
  if (amountCents !== undefined && reimbursedTotalCents < amountCents) return "partially_paid";
  return "paid";
}

/** Own share is only defined when both amounts are known (ADR-011). */
export function ownShareCents(
  claim: Pick<Claim, "amountCents" | "reimbursedCents">,
): number | undefined {
  if (claim.amountCents === undefined || claim.reimbursedCents === undefined) return undefined;
  return claim.amountCents - claim.reimbursedCents;
}

const OPEN_STATUSES: readonly ClaimStatus[] = ["submitted", "partially_paid"];

/** Open means submitted and not fully paid (DATA_MODEL.md, "never turn missing payment into paid"). */
export function isOpenStatus(status: ClaimStatus): boolean {
  return OPEN_STATUSES.includes(status);
}
