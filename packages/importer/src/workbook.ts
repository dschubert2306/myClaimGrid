import ExcelJS from 'exceljs';
import type { CellValue, RawRow, RawSheet } from './types';

const COLUMNS = 6;
const EPOCH_UTC = Date.UTC(1899, 11, 30);

/** Normalizes any ExcelJS cell value to a string, a number or null. Dates become serial numbers. */
function toCell(value: ExcelJS.CellValue): CellValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return (value.getTime() - EPOCH_UTC) / 86_400_000;
  if ('richText' in value) return value.richText.map((part) => part.text).join('');
  if ('result' in value) {
    const result = value.result;
    return typeof result === 'number' || typeof result === 'string' ? result : null;
  }
  if ('text' in value) return typeof value.text === 'string' ? value.text : null;
  if ('error' in value) return value.error;
  return null;
}

export function sheetsFromWorkbook(workbook: ExcelJS.Workbook): RawSheet[] {
  return workbook.worksheets.map((worksheet) => {
    const rows: RawRow[] = [];
    for (let r = 1; r <= worksheet.rowCount; r += 1) {
      const row = worksheet.getRow(r);
      const cells: CellValue[] = [];
      const raw: string[] = [];
      for (let c = 1; c <= COLUMNS; c += 1) {
        const cell = row.getCell(c);
        cells.push(toCell(cell.value));
        raw.push(cell.text);
      }
      rows.push({ row: r, cells, raw });
    }
    return { name: worksheet.name, rows };
  });
}

export async function readWorkbookFile(path: string): Promise<RawSheet[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path);
  return sheetsFromWorkbook(workbook);
}

export async function readWorkbookBuffer(buffer: ArrayBuffer): Promise<RawSheet[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  return sheetsFromWorkbook(workbook);
}
