/**
 * Invoice number normalization (IMPORT_SPEC.md). The raw value is always kept on the claim,
 * the normalized value is used for matching and duplicate detection.
 *
 * Steps: trim, remove file extensions, remove a configured person name, uppercase, unify
 * separators. Separators are unified to a single "-" and also inserted between letters and
 * digits, so "Re 107-26", "RE107/26" and "re_107_26" produce the same key.
 */

const FILE_EXTENSION = /\.(pdf|paf|jpe?g|png|heic|tiff?)$/i;
const SEPARATORS = /[\s_./\\-]+/g;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Words of the configured person names that may be appended to a number (at least 3 letters). */
function nameWords(personNames: readonly string[]): string[] {
  const words = new Set<string>();
  for (const name of personNames) {
    for (const word of name.split(/\s+/)) {
      if (word.length >= 3) words.add(word.toLowerCase());
    }
  }
  return [...words].sort((a, b) => b.length - a.length);
}

function removePersonName(value: string, words: readonly string[]): string {
  let result = value;
  for (const word of words) {
    const suffix = new RegExp(`[\\s_./\\\\-]*${escapeRegExp(word)}$`, 'i');
    const candidate = result.replace(suffix, '');
    // Only strip when something with a digit remains, so a number is never emptied.
    if (candidate !== result && /\d/.test(candidate)) result = candidate;
  }
  return result;
}

export function normalizeInvoiceNumber(raw: string, personNames: readonly string[] = []): string {
  let value = raw.trim();
  // Extensions can be stacked with a name ("123.pdf Anna"), so strip until stable.
  for (let i = 0; i < 3; i += 1) {
    const withoutName = removePersonName(value, nameWords(personNames)).trim();
    const withoutExt = withoutName.replace(FILE_EXTENSION, '').trim();
    if (withoutExt === value) break;
    value = withoutExt;
  }
  return value
    .toUpperCase()
    .replace(/(\p{L})(\d)/gu, '$1-$2')
    .replace(/(\d)(\p{L})/gu, '$1-$2')
    .replace(SEPARATORS, '-')
    .replace(/^-+|-+$/g, '');
}
