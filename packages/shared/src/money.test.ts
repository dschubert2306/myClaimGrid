import { describe, expect, it } from 'vitest';
import { eurosToCents, formatEuro, parseDecimalAmount, parseGermanAmount } from './money';

describe('parseGermanAmount', () => {
  it.each([
    ['1.234,56', 123456],
    ['1.234,56 €', 123456],
    ['1.234,56 €', 123456],
    ['EUR 212,50', 21250],
    ['212,5', 21250],
    ['212', 21200],
    ['0,05', 5],
    ['-12,00', -1200],
    ['1.234.567,89', 123456789],
  ])('parses %s', (input, expected) => {
    expect(parseGermanAmount(input)).toBe(expected);
  });

  it.each(['', 'abc', '12,345', '1.23,45', '1,234.56', '12,', ',50', '1 234,56', '12.5'])(
    'rejects %j',
    (input) => {
      expect(parseGermanAmount(input)).toBeNull();
    },
  );
});

describe('parseDecimalAmount', () => {
  it.each([
    ['1234.56', 123456],
    ['1234.5', 123450],
    ['1234', 123400],
    ['-0.99', -99],
  ])('parses %s', (input, expected) => {
    expect(parseDecimalAmount(input)).toBe(expected);
  });

  it.each(['1.234,56', '12.345', '', '1e3', 'NaN'])('rejects %j', (input) => {
    expect(parseDecimalAmount(input)).toBeNull();
  });
});

describe('eurosToCents', () => {
  it('converts spreadsheet numbers', () => {
    expect(eurosToCents(212.5)).toBe(21250);
    expect(eurosToCents(215)).toBe(21500);
    expect(eurosToCents(0.1 + 0.2)).toBe(30);
  });

  it('rejects more than two decimals and non-finite values', () => {
    expect(eurosToCents(1.005)).toBeNull();
    expect(eurosToCents(Number.NaN)).toBeNull();
    expect(eurosToCents(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('formatEuro', () => {
  it.each([
    [123456, '1.234,56 €'],
    [5, '0,05 €'],
    [0, '0,00 €'],
    [-1200, '-12,00 €'],
    [100000000, '1.000.000,00 €'],
  ])('formats %d', (cents, expected) => {
    expect(formatEuro(cents)).toBe(expected);
  });

  it('round trips with parseGermanAmount', () => {
    for (const cents of [0, 1, 99, 100, 123456, 99999999]) {
      expect(parseGermanAmount(formatEuro(cents))).toBe(cents);
    }
  });

  it('rejects non-integers', () => {
    expect(() => formatEuro(1.5)).toThrow(RangeError);
  });
});
