import { createHash, randomBytes } from 'node:crypto';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function encode(value: bigint, length: number): string {
  let rest = value;
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out = (CROCKFORD[Number(rest % 32n)] ?? '0') + out;
    rest /= 32n;
  }
  return out;
}

const time48 = (timeMs: number): bigint => BigInt(Math.max(0, Math.trunc(timeMs)));

/** A new ULID: 48-bit time and 80 random bits, so ids sort by creation time. */
export function newUlid(now: Date = new Date()): string {
  const random = BigInt(`0x${randomBytes(10).toString('hex')}`);
  return encode(time48(now.getTime()), 10) + encode(random, 16);
}

/**
 * A valid ULID whose random part comes from a hash of the seed. The same input always gives
 * the same id, which makes the Excel import idempotent (IMPORT_SPEC.md).
 */
export function deterministicUlid(timeMs: number, seed: string): string {
  const random = BigInt(`0x${createHash('sha256').update(seed).digest('hex').slice(0, 20)}`);
  return encode(time48(timeMs), 10) + encode(random, 16);
}

/** Provider ids are derived from the normalized name, so the importer and the API agree. */
export function providerIdFor(normalizedName: string): string {
  return `prov-${createHash('sha256').update(normalizedName).digest('hex').slice(0, 16)}`;
}
