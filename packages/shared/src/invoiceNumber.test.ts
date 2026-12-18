import { describe, expect, it } from "vitest";
import { normalizeInvoiceNumber } from "./invoiceNumber";

const names = ["Anna Muster", "Ben Muster", "Clara Beispiel"];

describe("normalizeInvoiceNumber", () => {
  it.each([
    ["Re 107-26", "RE-107-26"],
    ["RE107/26", "RE-107-26"],
    ["re_107_26", "RE-107-26"],
    ["  2026-0042  ", "2026-0042"],
    ["12345", "12345"],
  ])("unifies separators in %j", (raw, expected) => {
    expect(normalizeInvoiceNumber(raw, names)).toBe(expected);
  });

  it.each([
    ["12345.pdf", "12345"],
    ["12345.PDF", "12345"],
    ["12345.paf", "12345"],
    ["Re 107-26.pdf", "RE-107-26"],
  ])("removes file extensions from %j", (raw, expected) => {
    expect(normalizeInvoiceNumber(raw, names)).toBe(expected);
  });

  it.each([
    ["12345 Anna", "12345"],
    ["12345_ben", "12345"],
    ["12345Clara", "12345"],
    ["12345.pdf Anna", "12345"],
    ["Re 107-26 Muster", "RE-107-26"],
  ])("removes an appended person name from %j", (raw, expected) => {
    expect(normalizeInvoiceNumber(raw, names)).toBe(expected);
  });

  it("does not remove names that are not configured", () => {
    expect(normalizeInvoiceNumber("12345 Dora", names)).toBe("12345-DORA");
  });

  it("never empties a value that is only a name", () => {
    expect(normalizeInvoiceNumber("Anna", names)).toBe("ANNA");
  });

  it("returns an empty string for blank input", () => {
    expect(normalizeInvoiceNumber("   ", names)).toBe("");
  });

  it("is idempotent", () => {
    for (const raw of ["Re 107-26.pdf Anna", "RE107/26", "12345"]) {
      const once = normalizeInvoiceNumber(raw, names);
      expect(normalizeInvoiceNumber(once, names)).toBe(once);
    }
  });
});
