/** Name similarity used for matching patients to persons and providers to each other. */

/** Lower case, no accents-only differences, no punctuation, collapsed whitespace. */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[.,;:()"'`´]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function bigrams(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  const padded = ` ${text} `;
  for (let i = 0; i < padded.length - 1; i += 1) {
    const pair = padded.slice(i, i + 2);
    counts.set(pair, (counts.get(pair) ?? 0) + 1);
  }
  return counts;
}

/** Sørensen–Dice coefficient on character bigrams, 0 to 1. */
export function dice(a: string, b: string): number {
  const [x, y] = [normalizeText(a), normalizeText(b)];
  if (x === '' || y === '') return 0;
  if (x === y) return 1;
  const [bx, by] = [bigrams(x), bigrams(y)];
  let overlap = 0;
  for (const [pair, count] of bx) overlap += Math.min(count, by.get(pair) ?? 0);
  return (2 * overlap) / (x.length + y.length);
}
