/** Tiny RFC-4180 CSV writer with spreadsheet formula-injection protection (=, +, -, @, tab, CR). */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const csvRow = (cells: unknown[]) => cells.map(csvCell).join(',');
/** Joins rows with CRLF and prefixes a UTF-8 BOM so Excel shows accented names (é, ñ, ü, ă …) correctly. */
export const csvDocument = (rows: string[]) => '\uFEFF' + rows.join('\r\n') + '\r\n';
export const exportSlug = (title: string) =>
  title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'game';
export const csvFilename = (title: string, suffix: string) => `${exportSlug(title)}-${suffix}.csv`;
export const pdfFilename = (title: string, suffix: string) => `${exportSlug(title)}-${suffix}.pdf`;
export const xlsxFilename = (title: string, suffix: string) => `${exportSlug(title)}-${suffix}.xlsx`;
