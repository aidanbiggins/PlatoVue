/**
 * The funnel report as a spreadsheet: one sheet shaped like the page (week
 * rows, a band of stage columns per group under a merged group header, total
 * and average rows), and one listing the roles each group covers. A count
 * the data cannot give (held interviews at a stage it records none at) is
 * "—", not 0, in that column only.
 */

import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';
import { format } from 'date-fns';
import {
  PIPELINE_REVIEW_COLUMNS,
  pipelineReviewAverages,
  pipelineReviewTotals,
  type PipelineReviewColumn,
  type PipelineReviewWeek,
} from './pipelineReviewService';

const NA = '—';

export interface PipelineReviewExportGroup {
  label: string;
  weeks: PipelineReviewWeek[];
  roles: Array<{ title: string; count: number }>;
}

export function pipelineReviewWorkbook(groups: PipelineReviewExportGroup[], columns: PipelineReviewColumn[]): XLSX.WorkBook {
  const specs = PIPELINE_REVIEW_COLUMNS.filter(spec => columns.includes(spec.key));
  const header1: Array<string | null> = ['Week of'];
  const header2: Array<string | null> = [''];
  const merges: XLSX.Range[] = [];
  groups.forEach((group, index) => {
    const start = 1 + index * specs.length;
    header1.push(group.label, ...Array(specs.length - 1).fill(null));
    header2.push(...specs.map(spec => spec.label));
    if (specs.length > 1) merges.push({ s: { r: 0, c: start }, e: { r: 0, c: start + specs.length - 1 } });
  });
  const weekCount = groups[0]?.weeks.length ?? 0;
  const body: Array<Array<string | number | Date>> = Array.from({ length: weekCount }, (_, row) => {
    const week = groups[0].weeks[row];
    return [
      week.partial ? `${format(week.weekStart, 'yyyy-MM-dd')} (so far)` : week.weekStart,
      ...groups.flatMap(group => specs.map(spec => {
        const value = group.weeks[row]?.[spec.key];
        return value === null ? NA : value ?? 0;
      })),
    ];
  });
  const totals = ['Total', ...groups.flatMap(group => { const sum = pipelineReviewTotals(group.weeks); return specs.map(spec => sum[spec.key] ?? NA); })];
  const averageRows = groups.every(group => pipelineReviewAverages(group.weeks))
    ? [['Average per full week', ...groups.flatMap(group => {
      const avg = pipelineReviewAverages(group.weeks)!;
      return specs.map(spec => { const value = avg[spec.key]; return value === null ? NA : Math.round(value * 10) / 10; });
    })]]
    : [];
  const sheet = XLSX.utils.aoa_to_sheet([header1, header2, ...body, totals, ...averageRows], { cellDates: true, dateNF: 'yyyy-mm-dd' });
  sheet['!merges'] = merges;
  sheet['!cols'] = [{ wch: 20 }, ...groups.flatMap(() => specs.map(() => ({ wch: 14 })))];

  const roles = XLSX.utils.aoa_to_sheet([
    ['Group', 'Role', 'Requisitions'],
    ...groups.flatMap(group => group.roles.map(role => [group.label, role.title, role.count])),
  ]);
  roles['!cols'] = [{ wch: 24 }, { wch: 60 }, { wch: 12 }];

  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Funnel by week');
  XLSX.utils.book_append_sheet(book, roles, 'Roles included');
  return book;
}

export function downloadPipelineReviewXlsx(groups: PipelineReviewExportGroup[], columns: PipelineReviewColumn[], asOf: Date): void {
  const buffer = XLSX.write(pipelineReviewWorkbook(groups, columns), { bookType: 'xlsx', type: 'array', cellDates: true });
  saveAs(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `funnel-report-${format(asOf, 'yyyy-MM-dd')}.xlsx`);
}
