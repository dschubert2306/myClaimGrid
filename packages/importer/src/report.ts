import type { ImportPlan } from './plan';
import type { ReportCategory, ReportEntry } from './types';

const escapeCell = (value: string): string => value.replaceAll('|', '\\|').replaceAll('\n', ' ');

function section(title: string, entries: readonly ReportEntry[], withProposal = false): string[] {
  const lines = [`## ${title} (${entries.length})`, ''];
  if (entries.length === 0) return [...lines, 'None.', ''];
  const header = [
    'Sheet',
    'Row',
    'Original cells',
    'Reasons',
    ...(withProposal ? ['Proposed correction'] : []),
  ];
  lines.push(`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`);
  const sorted = [...entries].sort((a, b) => a.sheet.localeCompare(b.sheet) || a.row - b.row);
  for (const e of sorted) {
    const cells = [
      e.sheet,
      String(e.row),
      e.originalCells.map((c) => (c === '' ? '·' : c)).join(' ; '),
      e.reasons.join(', '),
      ...(withProposal ? [e.proposedCorrection ?? ''] : []),
    ];
    lines.push(`| ${cells.map(escapeCell).join(' | ')} |`);
  }
  return [...lines, ''];
}

/**
 * Markdown import report (IMPORT_SPEC.md). It contains real data, so the CLI refuses to write it
 * inside the repository.
 */
export function renderReport(
  plan: ImportPlan,
  meta: { runId: string; mode: 'dry-run' | 'write' },
): string {
  const by = (category: ReportCategory) => plan.report.filter((r) => r.category === category);
  const s = plan.summary;
  const lines = [
    `# Import report ${meta.runId}`,
    '',
    `Mode: ${meta.mode}`,
    '',
    '## Summary',
    '',
    `- Rows read: ${s.rowsRead}`,
    `- Rows imported: ${s.imported}`,
    `- Rows skipped (blank, year marker, ignored): ${s.skipped}`,
    `- Rows flagged for review: ${s.flagged}`,
    `- New providers: ${s.newProviders}`,
    `- Possible duplicates: ${s.possibleDuplicates}`,
    `- Rows with the unconfirmed amount column: ${s.amountColumnRows}`,
    '',
    '## Claims per person and year',
    '',
    '| Person | Year | Imported | Open |',
    '| --- | --- | --- | --- |',
  ];
  for (const [personName, years] of Object.entries(s.perPersonYear).sort()) {
    for (const [year, n] of Object.entries(years).sort()) {
      lines.push(`| ${escapeCell(personName)} | ${year} | ${n.claims} | ${n.open} |`);
    }
  }
  lines.push(
    '',
    ...section('Flagged rows', by('flagged'), true),
    ...section('New providers', by('new_provider')),
    ...section('Possible duplicates', by('possible_duplicate')),
    ...section('Unconfirmed amount column', by('amount_column_unconfirmed')),
    ...section('Ignored rows', by('ignored')),
  );
  return lines.join('\n');
}
