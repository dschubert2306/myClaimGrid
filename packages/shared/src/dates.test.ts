import { describe, expect, it } from 'vitest';
import {
  daysBetween,
  excelSerialToIso,
  formatGermanDate,
  isIsoDate,
  isPlausibleDate,
  parseGermanDate,
  todayIso,
  yearOf,
} from './dates';

describe('parseGermanDate', () => {
  it.each([
    ['02.03.2026', '2026-03-02'],
    ['2.3.2026', '2026-03-02'],
    [' 31.12.2025 ', '2025-12-31'],
    ['29.02.2024', '2024-02-29'],
  ])('parses %j', (input, expected) => {
    expect(parseGermanDate(input)).toBe(expected);
  });

  it.each([
    '29.02.2025',
    '32.01.2026',
    '01.13.2026',
    '02.03.296',
    '02.03.205',
    '02.03.26',
    '',
    'x',
  ])('rejects %j without guessing', (input) => {
    expect(parseGermanDate(input)).toBeNull();
  });
});

describe('excelSerialToIso', () => {
  it('uses the 1899-12-30 epoch', () => {
    expect(excelSerialToIso(45000)).toBe('2023-03-15');
    expect(excelSerialToIso(46023)).toBe('2026-01-01');
    expect(excelSerialToIso(1)).toBe('1899-12-31');
  });

  it('drops the time part', () => {
    expect(excelSerialToIso(45000.75)).toBe('2023-03-15');
  });

  it('rejects out of range values', () => {
    expect(excelSerialToIso(0)).toBeNull();
    expect(excelSerialToIso(-5)).toBeNull();
    expect(excelSerialToIso(Number.NaN)).toBeNull();
  });
});

describe('formatting and helpers', () => {
  it('formats German dates', () => {
    expect(formatGermanDate('2026-03-02')).toBe('02.03.2026');
    expect(() => formatGermanDate('2026-02-30')).toThrow(RangeError);
  });

  it('validates ISO dates', () => {
    expect(isIsoDate('2026-02-28')).toBe(true);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('2026-2-3')).toBe(false);
    expect(yearOf('2026-02-28')).toBe(2026);
  });

  it('computes days between dates across a DST change', () => {
    expect(daysBetween('2026-03-01', '2026-04-01')).toBe(31);
    expect(daysBetween('2026-04-01', '2026-03-01')).toBe(-31);
  });

  it('takes today from an injected clock in UTC', () => {
    expect(todayIso(new Date('2026-11-12T23:30:00Z'))).toBe('2026-11-12');
  });
});

describe('isPlausibleDate', () => {
  const today = '2026-11-12';
  it('accepts dates between 2020 and today', () => {
    expect(isPlausibleDate('2020-01-01', today)).toBe(true);
    expect(isPlausibleDate('2026-11-12', today)).toBe(true);
  });

  it('rejects a future year typed in the middle of the current year', () => {
    expect(isPlausibleDate('2027-03-02', today)).toBe(false);
  });

  it('rejects years before 2020', () => {
    expect(isPlausibleDate('2019-12-31', today)).toBe(false);
    expect(isPlausibleDate('0296-03-02', today)).toBe(false);
  });
});
