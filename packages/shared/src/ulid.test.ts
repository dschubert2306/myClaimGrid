import { describe, expect, it } from 'vitest';
import { deterministicUlid, newUlid } from './ulid';

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

describe('ulid', () => {
  it('creates valid ids that sort by time', () => {
    const a = newUlid(new Date('2026-01-01T00:00:00Z'));
    const b = newUlid(new Date('2026-01-01T00:00:01Z'));
    expect(a).toMatch(ULID);
    expect(a < b).toBe(true);
    expect(newUlid(new Date('2026-01-01T00:00:00Z'))).not.toBe(a);
  });

  it('is deterministic for the same seed and different for another', () => {
    expect(deterministicUlid(1000, 'a')).toBe(deterministicUlid(1000, 'a'));
    expect(deterministicUlid(1000, 'a')).not.toBe(deterministicUlid(1000, 'b'));
    expect(deterministicUlid(1000, 'a')).toMatch(ULID);
  });
});
