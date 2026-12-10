/**
 * The hover card on a hiring manager's name: their place in the published
 * org structure, drawn top-down from the top of the chart to them, so the
 * person just above them is who they report to. The chart's export date sits
 * under it, since an uploaded chart ages. Screen readers get the same line as
 * one sentence, nearest manager first. The hiring manager is named as the row
 * names them (`selfName`, already masked): the chart may spell them otherwise
 * (matched by email, or with a "(Contractor)" label), and a masked name must
 * not change between the row and its card.
 */
import React from 'react';
import type { ReportingLine, ReportingPerson } from '../../../services/orgReportingLine';

// One step of indent per level; a deeper chart keeps the last step.
const INDENT = ['', 'pl-3', 'pl-6', 'pl-9', 'pl-12', 'pl-[3.75rem]'];

/** "Oct 12", with the year when it is not this year. Read as a calendar date, not UTC midnight. */
export function chartDate(asOf: string, now = new Date()): string {
  const [year, month, day] = asOf.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year === now.getFullYear() ? {} : { year: 'numeric' }) });
}

export function ReportingLineCard({ line, selfName, asOf, mask }: { line: ReportingLine | null; selfName: string; asOf: string; mask: (name: string) => string }) {
  const nameOf = (p: ReportingPerson) => (line && p === line.person ? selfName : p.vacancy ? p.name : mask(p.name));
  const withTitle = (p: ReportingPerson) => `${nameOf(p)}${p.title ? `, ${p.title}` : ''}`;
  const dated = <span className="block border-t border-border/60 pt-1.5 text-muted-foreground">Org chart as of {chartDate(asOf)}</span>;
  if (!line) {
    return (
      <span className="block w-[17rem] max-w-full space-y-1.5 text-xs leading-snug">
        <span className="block text-foreground">Not matched in the org chart</span>
        {dated}
      </span>
    );
  }
  const rows = [...line.managers].reverse().concat(line.person);
  const spoken = line.managers.length
    ? `${withTitle(line.person)}, reports to ${line.managers.map(withTitle).join(', who reports to ')}.`
    : `${withTitle(line.person)}, at the top of the org chart.`;
  return (
    <span className="block w-[17rem] max-w-full space-y-1.5 text-xs leading-snug">
      <span className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Reporting line</span>
      <span className="sr-only">{spoken}</span>
      <span aria-hidden="true" className="block space-y-1">
        {rows.map((p, index) => {
          const self = index === rows.length - 1;
          return (
            <span key={index} className={`flex gap-1 ${INDENT[Math.min(index, INDENT.length - 1)]}`}>
              {index > 0 && <span className="text-muted-foreground">└</span>}
              <span className="min-w-0">
                <span className={`block break-words ${self ? 'font-semibold text-foreground' : 'text-foreground'}`}>{nameOf(p)}</span>
                {p.title && <span className="block break-words text-muted-foreground">{p.title}</span>}
              </span>
            </span>
          );
        })}
      </span>
      {dated}
    </span>
  );
}
