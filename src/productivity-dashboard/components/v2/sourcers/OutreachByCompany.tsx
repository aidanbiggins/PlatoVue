/**
 * Sourcers → Outreach → Outreach by company: Juicebox outreach over the
 * master date range by the company on each person's shortlist profile,
 * with the share of all outreach and how those people replied.
 *
 * Names are Juicebox's own. A search adds together every company whose
 * name contains a term ("soylent, hooli"), says which names it added, and
 * opens their rows. Every number opens the stored weekly rows it adds up.
 */
import React, { useMemo, useState } from 'react';
import { Building2, RotateCcw, Search } from 'lucide-react';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { NA } from '../format';
import { useEvidence } from '../evidence';
import { Button, Input, Notice } from '../../common/controls';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useTablePagination } from '../../../hooks/useTablePagination';
import { useCompanyOutreach } from '../../../hooks/useCompanyOutreach';
import {
  COMPANY_LABELS, COMPANY_NOTES, companyEvidence, companySearchTerms, formatShare, searchCompanies,
  type CompanyLine, type CompanyMeasure, type CompanyOutreachSummary,
} from '../../../services/outreachCompanyService';
import { asOfLabel, weekLabel, weeksSpanLabel } from '../../../services/outreachService';
import type { OutreachWindow } from '../../../types/outreach';

const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : NA);

/** What the company is and how the counts read: the panel's "?" and the Sourcers help drawer (sourcerHelp). */
export const OUTREACH_BY_COMPANY_HELP = `${COMPANY_NOTES.source} ${COMPANY_NOTES.enrollments} ${COMPANY_NOTES.share} ${COMPANY_NOTES.replies}`;

/** "Soylent, Soylent Systems and Hooli"; more than four names are counted, not listed. */
function namesOf(lines: CompanyLine[]): string {
  const names = lines.map(l => l.label);
  if (names.length > 4) return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The coverage and scope lines under the table: unknown weeks, capped weeks, filters outreach cannot apply. */
function coverageLines(summary: CompanyOutreachSummary): string[] {
  const lines: string[] = [];
  const shown = summary.weeks.length;
  const before = summary.notReadBeforeHistory.length;
  const pending = summary.notReadWeeks.length - before;
  if (before > 0) {
    lines.push(summary.historyStarts
      ? `Outreach by company starts the week of ${weekLabel(summary.historyStarts)} (UTC), so the ${before} earlier ${before === 1 ? 'week' : 'weeks'} of this range ${before === 1 ? 'is' : 'are'} left out, not counted as 0.`
      : 'Outreach by company has not been read yet. It fills in over the next syncs.');
  }
  if (pending > 0) {
    lines.push(`${pending} of ${shown} ${shown === 1 ? 'week' : 'weeks'} ${pending === 1 ? 'has' : 'have'} not been read by company yet, so ${pending === 1 ? 'it is' : 'they are'} left out; ${summary.readWeeks.length === 0 ? 'nothing is counted yet' : 'shares are of the weeks read'}. ${pending === 1 ? 'It fills' : 'They fill'} in over the next syncs.`);
  }
  if (summary.truncatedWeeks.length > 0) {
    lines.push(`${summary.truncatedWeeks.length === 1 ? 'One week' : `${summary.truncatedWeeks.length} weeks`} passed Juicebox's 100-row limit even read in pieces, so some companies may be missing.`);
  }
  if (summary.notNarrowedBy.length > 0) {
    lines.push(`Outreach is not narrowed by ${summary.notNarrowedBy.join(', ')}: Juicebox has no link to requisitions.`);
  }
  return lines;
}

export function OutreachByCompany({ window }: { window: OutreachWindow }) {
  const { mask } = useMask();
  const { openEvidence } = useEvidence();
  const { state, summary, error, reload } = useCompanyOutreach(window);
  const [query, setQuery] = useState('');
  const [sortColumn, setSortColumn] = useState('contacted');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  const terms = useMemo(() => companySearchTerms(query), [query]);
  const search = useMemo(() => (summary && terms.length ? searchCompanies(summary, terms) : null), [summary, terms]);
  const lines = useMemo(() => (search ? search.companies : summary?.companies ?? []), [search, summary]);
  const sorted = useMemo(() => {
    const dir = sortDirection === 'asc' ? 1 : -1;
    const value = (l: CompanyLine): number | string => (sortColumn === 'company' ? l.label.toLowerCase() : l.counts[sortColumn as CompanyMeasure] ?? 0);
    return [...lines].sort((a, b) => {
      // The people with no Juicebox profile are not a company: last in every sort.
      if (!a.company !== !b.company) return a.company ? -1 : 1;
      const av = value(a);
      const bv = value(b);
      const cmp = typeof av === 'string' || typeof bv === 'string' ? String(av).localeCompare(String(bv)) : av - bv;
      return dir * cmp || b.counts.contacted - a.counts.contacted || a.label.localeCompare(b.label);
    });
  }, [lines, sortColumn, sortDirection]);
  const table = useTablePagination(sorted);

  if (state === 'idle' || state === 'not_installed') return null;
  const nameMask = (name: string) => mask(name, 'name');
  const open = (picked: CompanyLine[], title: string) => summary && openEvidence(companyEvidence(summary, picked, title, nameMask));

  const count = (measure: CompanyMeasure) => ({
    key: measure, header: COMPANY_LABELS[measure], sortable: true, align: 'right' as const, cellClass: ' tabular-nums',
    render: (l: CompanyLine) => l.counts[measure].toLocaleString(),
  });
  const columns: DataTableColumn<CompanyLine>[] = [
    { key: 'company', header: 'Company', sortable: true, width: '24%', render: l => <span className={`block truncate text-sm ${l.company ? 'text-foreground' : 'text-muted-foreground'}`}>{l.label}</span> },
    count('contacted'),
    {
      key: 'share', header: 'Share', sortable: false, align: 'right', cellClass: ' tabular-nums', title: COMPANY_NOTES.share,
      render: l => formatShare(l.share),
    },
    {
      key: 'replied', header: COMPANY_LABELS.replied, sortable: true, align: 'right', cellClass: ' tabular-nums', title: 'Replied so far; people still in sequences have not answered yet',
      render: l => <span>{l.counts.replied.toLocaleString()} <span className="text-muted-foreground"><span className="sr-only">, reply rate so far </span>{pct(l.counts.replied, l.counts.contacted)}</span></span>,
    },
    count('interested'),
    count('scheduling'),
    count('question'),
    count('notInterested'),
    count('noReply'),
    count('stillRunning'),
    count('bounced'),
  ];

  const span = summary ? weeksSpanLabel(summary.readWeeks) : null;
  // "No Juicebox profile" is a line of people, not a company: counted apart.
  const noProfile = summary?.companies.find(l => !l.company) ?? null;
  const companyCount = summary ? summary.companies.length - (noProfile ? 1 : 0) : 0;
  const total = summary?.total?.contacted ?? 0;
  const notes = summary ? coverageLines(summary) : [];

  return (
    <section className="glass-panel p-4 space-y-3">
      <SectionHeaderV2 title="Outreach by company" icon={<Building2 className="w-4 h-4 text-muted-foreground" aria-hidden="true" />} help={OUTREACH_BY_COMPANY_HELP} />
      {state === 'loading' && !summary && <p className="text-sm text-muted-foreground">Reading outreach by company…</p>}
      {error && (
        <Notice tone="warning" compact action={<Button variant="secondary" icon={RotateCcw} onClick={reload}>Try again</Button>}>
          Outreach by company could not be read{summary ? '; these are the last numbers read' : ''}.
        </Notice>
      )}
      {summary && (
        <>
          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <p className="text-sm text-muted-foreground">
              {total > 0
                ? <>{companyCount.toLocaleString()} {companyCount === 1 ? 'company' : 'companies'}{noProfile ? `, plus ${noProfile.counts.contacted.toLocaleString()} with no Juicebox profile` : ''}; {total.toLocaleString()} put into outreach{span ? ` in the ${span}` : ''}.</>
                : summary.readWeeks.length ? 'No Juicebox outreach in these weeks.' : 'Not read by company for these weeks yet.'}
            </p>
            <Input type="search" leadingIcon={Search} wrapperClassName="w-full md:w-72"
              aria-label="Find companies" placeholder="Find companies, e.g. soylent, hooli"
              value={query} onChange={event => setQuery(event.target.value)} />
          </div>
          {search && (
            search.companies.length > 0 ? (
              <button type="button" onClick={() => open(search.companies, `${namesOf(search.companies)} · put into outreach`)}
                className="w-full min-h-[44px] rounded-xl border border-border/50 bg-muted/30 p-3 text-left text-sm hover:bg-muted/50"
                data-testid="company-search-total">
                <span className="font-semibold text-foreground tabular-nums">{search.counts.contacted.toLocaleString()} put into outreach</span>
                <span className="text-foreground"> at {namesOf(search.companies)}</span>
                <span className="text-muted-foreground tabular-nums">
                  {' '}· {formatShare(search.share)} of {total.toLocaleString()} · {search.counts.replied.toLocaleString()} replied ({pct(search.counts.replied, search.counts.contacted)}) · {search.counts.interested.toLocaleString()} positive · {search.counts.notInterested.toLocaleString()} not interested
                </span>
                {search.unmatched.length > 0 && <span className="block text-xs text-muted-foreground">No company name contains {search.unmatched.map(t => `"${t}"`).join(' or ')}.</span>}
              </button>
            ) : (
              <p className="text-sm text-muted-foreground">No company name contains {search.terms.map(t => `"${t}"`).join(' or ')} in these weeks.</p>
            )
          )}
          {lines.length > 0 && (
            <div className="overflow-x-auto">
              <DataTableV2<CompanyLine>
                columns={columns}
                data={table.pageRows}
                pagination={table.pagination}
                keyExtractor={l => l.company || '(none)'}
                sortColumn={sortColumn}
                sortDirection={sortDirection}
                onSort={(column, direction) => { setSortColumn(column); setSortDirection(direction); }}
                onRowClick={l => open([l], `${l.label} · put into outreach`)}
                rowLabel={l => `${l.label}: ${l.counts.contacted.toLocaleString()} put into outreach, ${formatShare(l.share)} of all`}
                density="compact"
                minWidth="1040px"
                caption="Juicebox outreach by the company on each person's shortlist profile over the date range; select a row to see its weekly rows"
                mobileCards={{ titleKey: 'company', primaryKeys: ['contacted', 'share', 'replied', 'notInterested'], disclosureLabel: 'All measures', mobilePageSize: 8 }}
              />
            </div>
          )}
          {/* What the company is and how the counts read are behind the
              title's "?" and in the page's help (OUTREACH_BY_COMPANY_HELP);
              under the table, only coverage and the date. */}
          {(notes.length > 0 || summary.asOf) && (
            <div className="space-y-1 text-xs text-muted-foreground" data-testid="company-notes">
              {notes.map(line => <p key={line}>{line}</p>)}
              {summary.asOf && <p>As of {asOfLabel(summary.asOf)}.</p>}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default OutreachByCompany;
