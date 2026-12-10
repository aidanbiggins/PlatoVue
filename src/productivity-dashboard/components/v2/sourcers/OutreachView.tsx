/**
 * Sourcers → Outreach: the team's Juicebox outreach over the master date
 * range, by week and by person, each person beside the applications
 * Greenhouse credits them with. Also the band the Sourcer view shows for
 * one person.
 *
 * Every number opens the Juicebox weekly rows it adds up from. The two
 * systems are not linked candidate by candidate, so no rate is drawn between
 * them; the Greenhouse column only sits beside the outreach.
 */
import React, { useMemo, useState } from 'react';
import { Users } from 'lucide-react';
import { LabelTitle } from '../HeadingsV2';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { NA } from '../format';
import { useEvidence } from '../evidence';
import { useMask } from '../../../contexts/DataMaskingContext';
import { personLineProps, useReportingLinesOn } from '../common/personLine';
import { useTablePagination } from '../../../hooks/useTablePagination';
import { outreachEvidence } from '../../../services/evidenceRows';
import { OUTREACH_LABELS, outreachCopy, outreachShowsNumbers } from '../../../services/outreachService';
import type { SourcerReport } from '../../../services/sourcerReportService';
import type { OutreachPerson, OutreachSummary } from '../../../types/outreach';
import { OutreachStatusNotice } from '../outreach/OutreachStatusNotice';
import { OutreachTiles } from '../outreach/OutreachTiles';
import { OutreachWeeksChart } from '../outreach/OutreachWeeksChart';
import { creditedAddsFor, sourcerIdFor } from './outreachPeople';
import { OutreachByCompany } from './OutreachByCompany';
import { AGENT_CREDIT_NOTE, OUTREACH_WEEKS_HELP } from '../../../help/pageHelp/shared';

/** Who an agent's lead counts for: the Outreach by person "?" and the Sourcers help drawer (sourcerHelp). */
export { AGENT_CREDIT_NOTE };

/** Headers that may wrap to two lines, so a long label never runs into the column beside it. */
const WRAP_HEADER = '!whitespace-normal leading-tight';

const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : NA);

/** Weeks were read from Juicebox, and nothing is still loading: the numbers (or their dashes) have something to say. */
function hasHistory(summary: OutreachSummary): boolean {
  return summary.status.kind !== 'loading' && (summary.coverage.firstWeek !== null || outreachShowsNumbers(summary));
}

/** The coverage lines the status notice leaves out when no week of the range is synced. */
function NoSyncedWeeks({ summary }: { summary: OutreachSummary }) {
  if (outreachShowsNumbers(summary)) return null;
  const lines = outreachCopy.coverage(summary);
  if (lines.length === 0) return null;
  return <>{lines.map(line => <p key={line} className="text-xs text-muted-foreground">{line}</p>)}</>;
}

interface PersonRow {
  person: OutreachPerson;
  /** Masked name, or the label shown in place of one. */
  name: string;
  /** A second line: why a Juicebox user has no PlatoVue person, or that they left. */
  note: string | null;
  /** Credited adds in Greenhouse; null when there is no PlatoVue person, undefined while there is no Greenhouse report. */
  credited: number | null | undefined;
}

export interface OutreachViewProps {
  summary: OutreachSummary;
  /** The Greenhouse sourcer report for the same range; null while it is measured. */
  report: SourcerReport | null;
  isAdmin: boolean;
  /** Open the Sourcer view on this id. */
  onOpenSourcer: (id: string) => void;
  /** Read the outreach again; offered beside a failed weekly-numbers read. */
  onRetry?: () => Promise<void>;
}

export function OutreachView({ summary, report, isAdmin, onOpenSourcer, onRetry }: OutreachViewProps) {
  const { mask } = useMask();
  const { openEvidence } = useEvidence();
  const linesOn = useReportingLinesOn();
  const [sortColumn, setSortColumn] = useState('contacted');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  const rows = useMemo<PersonRow[]>(() => summary.people.map(person => ({
    person,
    name: person.kind !== 'no_owner' && person.name ? mask(person.name, 'name') : person.fallbackLabel,
    note: person.kind === 'not_matched' && person.why ? OUTREACH_LABELS.why[person.why]
      : person.departed ? OUTREACH_LABELS.departed : null,
    credited: report ? creditedAddsFor(person, report) : person.kind === 'matched' ? undefined : null,
  })), [summary.people, report, mask]);

  const sorted = useMemo(() => {
    const dir = sortDirection === 'asc' ? 1 : -1;
    const value = (r: PersonRow): number | string => {
      const t = r.person.totals;
      switch (sortColumn) {
        case 'person': return r.name.toLowerCase();
        case 'replied': return t.replied;
        case 'interested': return t.interested;
        case 'scheduling': return t.scheduling;
        case 'agentAuto': return t.byEnrolledBy.agent_auto;
        case 'credited': return r.credited ?? -1;
        default: return t.contacted;
      }
    };
    // People PlatoVue cannot match, and outreach with no owner, stay last whichever way the table is sorted.
    const residual = (r: PersonRow) => (r.person.kind === 'matched' ? 0 : r.person.kind === 'not_matched' ? 1 : 2);
    return [...rows].sort((a, b) => {
      const byKind = residual(a) - residual(b);
      if (byKind) return byKind;
      const av = value(a);
      const bv = value(b);
      const cmp = typeof av === 'string' || typeof bv === 'string' ? String(av).localeCompare(String(bv)) : av - bv;
      return dir * cmp || b.person.totals.contacted - a.person.totals.contacted || a.name.localeCompare(b.name);
    });
  }, [rows, sortColumn, sortDirection]);
  const table = useTablePagination(sorted);

  const openPerson = (r: PersonRow) => {
    const id = r.person.kind === 'matched' ? sourcerIdFor(r.person, report) : null;
    openEvidence(outreachEvidence(summary, {
      measure: 'contacted',
      personKey: r.person.key,
      title: `${r.name} · ${OUTREACH_LABELS.contacted.toLowerCase()}`,
      actions: id ? [{ label: 'Open sourcer view', onSelect: () => onOpenSourcer(id) }] : undefined,
    }));
  };

  const columns: DataTableColumn<PersonRow>[] = [
    {
      key: 'person', header: 'Person', sortable: true, width: '24%',
      render: r => (
        <span className="block min-w-0">
          <span className="block truncate text-sm text-foreground" {...personLineProps(r.person.kind === 'matched' ? r.person.userIds : null, linesOn)}>{r.name}</span>
          {r.note && <span className="block truncate text-xs text-muted-foreground">{r.note}</span>}
        </span>
      ),
    },
    { key: 'contacted', header: OUTREACH_LABELS.contacted, sortable: true, align: 'right', cellClass: ' tabular-nums', render: r => r.person.totals.contacted.toLocaleString() },
    {
      key: 'replied', header: OUTREACH_LABELS.replied, sortable: true, align: 'right', cellClass: ' tabular-nums', title: 'Replied so far; people still in sequences have not answered yet',
      render: r => <span>{r.person.totals.replied.toLocaleString()} <span className="text-muted-foreground"><span className="sr-only">, reply rate so far </span>{pct(r.person.totals.replied, r.person.totals.contacted)}</span></span>,
    },
    { key: 'interested', header: OUTREACH_LABELS.interested, sortable: true, align: 'right', cellClass: ' tabular-nums', render: r => r.person.totals.interested.toLocaleString() },
    { key: 'scheduling', header: OUTREACH_LABELS.scheduling, sortable: true, align: 'right', cellClass: ' tabular-nums', render: r => r.person.totals.scheduling.toLocaleString() },
    {
      key: 'agentAuto', header: 'Agent, unapproved', sortable: true, align: 'right', cellClass: ' tabular-nums', headerClass: WRAP_HEADER,
      title: OUTREACH_LABELS.agentAuto,
      render: r => r.person.totals.byEnrolledBy.agent_auto.toLocaleString(),
    },
    {
      key: 'credited', header: 'Greenhouse credited adds', sortable: true, align: 'right', cellClass: ' tabular-nums', headerClass: WRAP_HEADER,
      title: 'Applications Greenhouse credits to this person as sourcer, added in the date range. Not linked to their Juicebox outreach.',
      render: r => (r.credited == null
        ? <span className="text-muted-foreground" title={r.credited === undefined ? 'Greenhouse credits are not measured yet' : r.note ?? OUTREACH_LABELS.noOwner}>{NA}</span>
        : r.credited.toLocaleString()),
    },
  ];

  const numbers = hasHistory(summary);

  return (
    <div className="space-y-4 md:space-y-6">
      <OutreachStatusNotice summary={summary} isAdmin={isAdmin} onRetry={onRetry} />
      {numbers && (
        <>
          <NoSyncedWeeks summary={summary} />
          <OutreachTiles summary={summary} />
          <section className="glass-panel p-4">
            <SectionHeaderV2 title={`${OUTREACH_LABELS.contacted} by week`} help={OUTREACH_WEEKS_HELP} />
            <OutreachWeeksChart summary={summary} />
          </section>
          <section className="glass-panel p-4">
            <SectionHeaderV2 title="Outreach by person" icon={<Users className="w-4 h-4 text-muted-foreground" aria-hidden="true" />} help={AGENT_CREDIT_NOTE} />
            <div className="overflow-x-auto">
              <DataTableV2<PersonRow>
                columns={columns}
                data={table.pageRows}
                pagination={table.pagination}
                keyExtractor={r => r.person.key}
                sortColumn={sortColumn}
                sortDirection={sortDirection}
                onSort={(column, direction) => { setSortColumn(column); setSortDirection(direction); }}
                onRowClick={openPerson}
                rowLabel={r => `${r.name}: ${r.person.totals.contacted.toLocaleString()} put into outreach`}
                density="compact"
                minWidth="860px"
                caption="Juicebox outreach per person over the date range, beside the applications Greenhouse credits them with; select a row to see that person's weekly rows"
                mobileCards={{ titleKey: 'person', primaryKeys: ['contacted', 'replied', 'agentAuto', 'credited'], disclosureLabel: 'All measures', mobilePageSize: 8 }}
                emptyState={<p className="p-4 text-sm text-muted-foreground">No Juicebox outreach in these weeks.</p>}
              />
            </div>
            {/* Who an agent's lead counts for is behind the title's "?" and in the page's help; that replies are so far is in the page's help. */}
          </section>
          <OutreachByCompany window={summary.window} />
        </>
      )}
    </div>
  );
}

export interface SourcerOutreachBandProps {
  /** The team's outreach over the range, for its status and coverage. */
  team: OutreachSummary;
  /** This person's outreach, whatever the Recruiters filter says; null when no Juicebox user's email is theirs. */
  summary: OutreachSummary | null;
  /** The person's name, masked. */
  name: string;
  isAdmin: boolean;
}

/** One person's Juicebox outreach in the Sourcer view, under their name. */
export function SourcerOutreachBand({ team, summary, name, isAdmin }: SourcerOutreachBandProps) {
  const kind = team.status.kind;
  if (kind === 'not_connected' || kind === 'unavailable') return null;
  return (
    <section className="space-y-3">
      <LabelTitle className="mb-3 pb-2 border-b border-border/50">Outreach (Juicebox)</LabelTitle>
      <OutreachStatusNotice summary={summary ?? team} isAdmin={isAdmin} showScope={summary !== null} />
      {summary ? (
        <>
          <NoSyncedWeeks summary={summary} />
          <OutreachTiles summary={summary} />
          <OutreachWeeksChart summary={summary} />
        </>
      ) : hasHistory(team) && (
        <p className="text-sm text-muted-foreground">No Juicebox outreach under {name}&apos;s email in these weeks.</p>
      )}
    </section>
  );
}

export default OutreachView;
