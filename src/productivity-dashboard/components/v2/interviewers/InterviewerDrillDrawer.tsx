/**
 * The drawer behind every tile and line on the interviewer load screen.
 * Three shapes: the interview ledger (one row per interview, with the ATS
 * link, the role, the recruiter and where each scorecard stands), a list of
 * people, or this week's breaks. Every role and person named opens its page,
 * and the drawer closes as it does.
 */
import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { GlassDrawer } from '../../common/GlassDrawer';
import { Chip, Input } from '../../common/controls';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { NA, formatDate } from '../format';
import { useTablePagination } from '../../../hooks/useTablePagination';
import { RECORDED_SITTING_LABEL, type InterviewLedgerRow, type InterviewerLoadReport, type InterviewerRow, type OverBudgetAlert, type PanelFragility } from '../../../services/interviewerLoadService';
import { candidateRowLabel } from '../../../services/atsLinks';
import { CandidateLabel, CandidateNamesScope } from '../common/CandidateLabel';
import { cardFor, endOf, ledgerTotals, lengthFor, rowLength, type Drill } from './drill';
import { FragilitySection, OverBudgetSection } from './sections';
import { OverlayEntityLink } from '../OverlayEntityLink';
import { PERSON_LINE_ATTR, personLineProps, useReportingLinesOn } from '../common/personLine';

type Mask = (v: string, k: 'name') => string;

const one = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const pct = (n: number | null | undefined) => (n == null ? NA : `${Math.round(n * 100)}%`);
const overdue = (h: number) => (h >= 48 ? `${Math.round(h / 24)}d` : `${Math.round(h)}h`);
/** A recorded interview's day is a date: Greenhouse keeps it at a placeholder noon, so no clock time is ever printed for it. */
const when = (r: InterviewLedgerRow) => (r.recordedByScorecard ? `${formatDate(r.startedAt)}, time not recorded` : `${formatDate(r.startedAt)} ${r.startedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
const recordedDateNote = (r: InterviewLedgerRow) => (r.startDatedBySubmission ? 'time not recorded · dated by scorecard submission' : 'time not recorded');
/** Names and titles in reading order: "Role 2" before "Role 10". */
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const TEXT_COLUMNS = ['candidate', 'role', 'interviewers'];
const RECOMMENDATION: Record<string, string> = { strong_yes: 'Strong yes', yes: 'Yes', no: 'No', definitely_not: 'Definitely not', no_decision: 'No decision' };

interface Props {
  drill: Drill | null;
  report: InterviewerLoadReport;
  mask: Mask;
  onClose: () => void;
  /** A person in a people list was chosen: open their rows. */
  onPickPerson: (row: InterviewerRow) => void;
  /** A fragile panel in this week's breaks was chosen: open its req's rows. */
  onPickPanel?: (panel: PanelFragility) => void;
  /** An over-budget person in this week's breaks was chosen: open their booked week. */
  onPickOverBudget?: (alert: OverBudgetAlert) => void;
}

export function InterviewerDrillDrawer({ drill, report, mask, onClose, onPickPerson, onPickPanel, onPickOverBudget }: Props) {
  return (
    <GlassDrawer open={drill !== null} title={drill?.title ?? ''} subtitle="Interviewers" description={drill?.description} onClose={onClose} size="lg">
      {drill?.kind === 'ledger' && <LedgerTable key={drill.title} drill={drill} report={report} mask={mask} onLeave={onClose} />}
      {drill?.kind === 'people' && <PeopleTable rows={drill.rows} mask={mask} onPick={onPickPerson} onLeave={onClose} />}
      {drill?.kind === 'breaks' && (
        <div className="space-y-6">
          <OverBudgetSection report={report} mask={mask} onPick={onPickOverBudget} onLeave={onClose} />
          <FragilitySection fragile={report.fragility.filter(f => f.fragile)} measured={report.fragility.length} unnamed={report.noInterviewerLedger?.length ?? 0} config={report.config} mask={mask} onPick={onPickPanel} onLeave={onClose} />
        </div>
      )}
    </GlassDrawer>
  );
}

function scorecardSummary(row: InterviewLedgerRow, interviewerId: string | undefined, now: Date, chaseAfterHours: number, latencyBadHours: number) {
  if (row.status === 'upcoming') return { text: 'Booked', tone: 'text-muted-foreground', missing: 0, latency: -1 };
  if (row.status === 'stale') return { text: 'Did not happen', tone: 'text-warning', missing: 0, latency: -1 };
  const mine = cardFor(row, interviewerId);
  if (interviewerId) {
    if (!mine) return { text: 'Not sat', tone: 'text-muted-foreground', missing: 0, latency: -1 };
    if (mine.submittedAt) {
      const rec = mine.recommendation ? ` · ${RECOMMENDATION[mine.recommendation] ?? mine.recommendation}` : '';
      // No latency when no booking set the clock (recorded by scorecard): say submitted, never "0h".
      if (mine.latencyHours == null) return { text: `Submitted${rec}`, tone: 'text-foreground', missing: 0, latency: -1 };
      return { text: `Submitted · ${Math.round(mine.latencyHours)}h${rec}`, tone: mine.latencyHours > latencyBadHours ? 'text-destructive' : 'text-foreground', missing: 0, latency: mine.latencyHours };
    }
    const hours = (now.getTime() - endOf(row).getTime()) / 3600000;
    return { text: hours >= chaseAfterHours ? `Missing · ${overdue(hours - chaseAfterHours)} overdue` : 'Missing', tone: 'text-destructive', missing: 1, latency: -1 };
  }
  // Recorded by scorecard alone: its card is the record, so nothing was owed
  // and the header's totals leave it out (ledgerTotals). Say so, never "1 of 1".
  if (row.recordedByScorecard) return { text: 'Recorded by scorecard', tone: 'text-muted-foreground', missing: 0, latency: -1 };
  // Held with nobody named on it: no one owes a card.
  if (row.scorecards.length === 0) return { text: 'None owed', tone: 'text-muted-foreground', missing: 0, latency: -1 };
  const submitted = row.scorecards.filter(c => c.submittedAt);
  const missing = row.scorecards.length - submitted.length;
  // A card with no latency (recorded by scorecard) is submitted but sets no pace.
  const worst = submitted.reduce((m, c) => (c.latencyHours == null ? m : Math.max(m, c.latencyHours)), -1);
  const latency = worst >= 0 ? ` · ${Math.round(worst)}h` : '';
  return {
    text: `${submitted.length} of ${row.scorecards.length}${missing > 0 ? ` · ${missing} missing` : latency}`,
    tone: missing > 0 ? 'text-destructive' : worst > latencyBadHours ? 'text-warning' : 'text-foreground',
    missing,
    latency: worst,
  };
}

/** A row's length: booked as is, an estimate marked "~", unknown as NA (never 0h). */
function LengthCell({ row, interviewerId }: { row: InterviewLedgerRow; interviewerId?: string }) {
  const { minutes, estimated } = rowLength(row, interviewerId);
  if (minutes === null) return <span title="Length unknown">{NA}</span>;
  if (!estimated) {
    const booked = interviewerId !== undefined ? lengthFor(row, interviewerId)?.basisText : row.lengths.length === 1 ? row.lengths[0].basisText : 'Booked slot lengths, each panelist\'s added up';
    return <span title={booked}>{one(minutes / 60)}h</span>;
  }
  return (
    <span className="text-muted-foreground" title="Estimated: no booked length (the line under the role says how)">
      <span aria-hidden="true">~</span><span className="sr-only">about </span>{one(minutes / 60)}h
    </span>
  );
}

/**
 * The line under the role saying where a length came from, when it is not a
 * booked slot: "Length est. 30 min, own median of 12 booked HM screens" or
 * "Length unknown". A panel names each panelist whose length is not booked.
 */
function lengthNote(row: InterviewLedgerRow, interviewerId: string | undefined, mask: Mask, linesOn: boolean): React.ReactNode {
  const words = (basis: string, text: string) => (basis === 'none' ? 'unknown' : text);
  if (interviewerId !== undefined || row.lengths.length === 1) {
    const l = interviewerId !== undefined ? lengthFor(row, interviewerId) : row.lengths[0];
    return !l || l.basis === 'slot' ? null : `Length ${words(l.basis, l.basisText)}`;
  }
  // Each panelist's name carries their reporting line; the words between stay as they read.
  const parts = row.lengths
    .filter(l => l.basis !== 'slot')
    .map((l, i) => {
      const name = mask(row.interviewerNames[row.interviewerIds.indexOf(l.interviewerId)] ?? l.interviewerId, 'name');
      const line = personLineProps(l.interviewerId, linesOn);
      return <React.Fragment key={i}>{i > 0 && '; '}{line[PERSON_LINE_ATTR] ? <span {...line}>{name}</span> : name}{` ${words(l.basis, l.basisText)}`}</React.Fragment>;
    });
  return parts.length > 0 ? <>Length: {parts}</> : null;
}

/** "3.0 hours", "3.0 hours (1.0 estimated)", "hours unknown"; then how many lengths are unknown. */
function hoursText(t: ReturnType<typeof ledgerTotals>, noun: string): string {
  if (t.hoursKnown === 0 && t.hoursUnknown > 0) return `${noun} unknown`;
  const est = t.hoursEstimated > 0 ? ` (${one(t.hoursEstimated)} estimated)` : '';
  const unknown = t.hoursUnknown > 0 ? ` · ${t.hoursUnknown} of unknown length` : '';
  return `${one(t.hours)} ${noun}${est}${unknown}`;
}

function LedgerTable({ drill, report, mask, onLeave }: { drill: Extract<Drill, { kind: 'ledger' }>; report: InterviewerLoadReport; mask: Mask; /** Closes the drawer as a name opens its page. */ onLeave: () => void }) {
  const [query, setQuery] = useState('');
  const linesOn = useReportingLinesOn();
  const [missingOnly, setMissingOnly] = useState(false);
  const [last7, setLast7] = useState(false);
  const [sortColumn, setSortColumn] = useState<string>(drill.emphasis === 'hours' ? 'length' : drill.emphasis === 'latency' || drill.emphasis === 'scorecards' ? 'scorecards' : 'when');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const now = report.asOf;
  const chaseAfter = report.config.chaseAfterHours;
  const latencyBad = report.config.latencyBadHours;

  const hasCompleted = drill.rows.some(r => r.status === 'completed');
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const weekAgo = new Date(now.getTime() - 7 * 86400000);
    const kept = drill.rows.filter(r => {
      if (missingOnly && scorecardSummary(r, drill.interviewerId, now, chaseAfter, latencyBad).missing === 0) return false;
      if (last7 && (r.status !== 'completed' || endOf(r) < weekAgo)) return false;
      if (!q) return true;
      const hay = [r.reqTitle, r.kit ?? '', r.recruiterName ?? '', candidateRowLabel(null, r.candidateId), ...r.interviewerNames].join(' ').toLowerCase();
      return hay.includes(q);
    });
    const val = (r: InterviewLedgerRow): number => {
      switch (sortColumn) {
        // The length the hours count: booked or estimated; unknown sorts last.
        case 'length': return rowLength(r, drill.interviewerId).minutes ?? -1;
        case 'scorecards': {
          const s = scorecardSummary(r, drill.interviewerId, now, chaseAfter, latencyBad);
          return s.missing > 0 ? 1e9 + s.missing : s.latency;
        }
        default: return r.startedAt.getTime();
      }
    };
    const dir = sortDirection === 'asc' ? 1 : -1;
    // The text columns sort as text; ties fall back to the newest first.
    const text = (r: InterviewLedgerRow): string => {
      switch (sortColumn) {
        case 'candidate': return candidateRowLabel(null, r.candidateId);
        case 'role': return r.reqTitle;
        default: return r.interviewerNames.map(n => mask(n, 'name')).join(', ');
      }
    };
    if (TEXT_COLUMNS.includes(sortColumn)) {
      return kept.sort((a, b) => byName(text(a), text(b)) * dir || b.startedAt.getTime() - a.startedAt.getTime());
    }
    return kept.sort((a, b) => (val(a) - val(b)) * dir || b.startedAt.getTime() - a.startedAt.getTime());
  }, [drill.rows, drill.interviewerId, query, missingOnly, last7, sortColumn, sortDirection, now, chaseAfter, latencyBad, mask]);
  const table = useTablePagination(rows);
  const visibleCandidateIds = table.pageRows.map(r => r.candidateId);
  const totals = ledgerTotals(rows, drill.interviewerId);

  // Six wrapping columns on percentage widths so the table fits the drawer.
  const columns: DataTableColumn<InterviewLedgerRow>[] = [
    { key: 'when', header: 'When', sortable: true, width: '15%', cellClass: 'tabular-nums align-top', render: r => <span className="text-sm text-foreground">{formatDate(r.startedAt)}<span className="block text-xs text-muted-foreground">{r.recordedByScorecard ? recordedDateNote(r) : r.startedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></span> },
    {
      key: 'candidate', header: 'Candidate', sortable: true, width: '18%', cellClass: 'align-top [overflow-wrap:anywhere]',
      render: r => <CandidateLabel candidateId={r.candidateId} atsCandidateId={r.atsCandidateId} className="text-sm" from="Interviewers" onOpenPage={onLeave} />,
    },
    {
      key: 'role', header: 'Role', sortable: true, width: '25%', cellClass: 'align-top [overflow-wrap:anywhere]',
      render: r => (
        <div>
          <div className="text-sm text-foreground break-words"><OverlayEntityLink kind="role" id={r.reqId} from="Interviewers" onLeave={onLeave}>{r.reqTitle}</OverlayEntityLink></div>
          <div className="text-xs text-muted-foreground break-words">{r.kit ?? 'Interview'}{r.recruiterName ? <> · recruiter <OverlayEntityLink kind="recruiter" id={r.recruiterId} from="Interviewers" onLeave={onLeave}>{mask(r.recruiterName, 'name')}</OverlayEntityLink></> : ''}</div>
          {r.recordedByScorecard && <div className="text-xs text-muted-foreground break-words">{RECORDED_SITTING_LABEL}</div>}
          {lengthNote(r, drill.interviewerId, mask, linesOn) && <div className="text-xs text-muted-foreground break-words">{lengthNote(r, drill.interviewerId, mask, linesOn)}</div>}
        </div>
      ),
    },
    { key: 'interviewers', header: 'Panel', sortable: true, width: '18%', cellClass: 'align-top [overflow-wrap:anywhere]', render: r => <span className="text-sm text-muted-foreground">{r.interviewerNames.length > 0 ? r.interviewerNames.map((n, i) => <React.Fragment key={r.interviewerIds[i] ?? i}>{i > 0 && ', '}<OverlayEntityLink kind="interviewer" id={r.interviewerIds[i]} from="Interviewers" onLeave={onLeave}>{mask(n, 'name')}</OverlayEntityLink></React.Fragment>) : 'None recorded'}</span> },
    {
      key: 'length', header: 'Length', align: 'right', sortable: true, width: '8%', cellClass: 'tabular-nums align-top',
      title: drill.interviewerId
        ? 'The booked slot length; ~ marks an estimate for an interview held with no booked length (the line under the role says how)'
        : 'Each panelist\'s length, summed; ~ marks an estimate for an interview held with no booked length (the line under the role says how)',
      render: r => <LengthCell row={r} interviewerId={drill.interviewerId} />,
    },
    {
      key: 'scorecards', header: drill.interviewerId ? 'Scorecard' : 'Scorecards', align: 'right', sortable: true, width: '16%', cellClass: 'tabular-nums align-top [overflow-wrap:anywhere]',
      title: drill.interviewerId ? 'This person\'s scorecard and hours from interview end to submission' : 'Submitted of owed; the slowest submission\'s hours',
      render: r => { const s = scorecardSummary(r, drill.interviewerId, now, chaseAfter, latencyBad); return <span className={s.tone}>{s.text}</span>; },
    },
  ];

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground tabular-nums">
        {drill.interviewerId ? (
          <>
            {totals.interviews} {totals.interviews === 1 ? 'interview' : 'interviews'} · {hoursText(totals, 'hours')}{totals.owed > 0 ? ` · ${totals.submitted} of ${totals.owed} scorecards submitted (${pct(totals.submitted / totals.owed)})` : ''}
            <span className="text-muted-foreground/80"> · {totals.panelKnown === 0 && totals.panelUnknown > 0 ? 'panel interviewer-hours unknown' : `panel ${one(totals.panelHours)} interviewer-hours`}</span>
          </>
        ) : (
          <>{totals.interviews} {totals.interviews === 1 ? 'interview' : 'interviews'} · {hoursText(totals, 'interviewer-hours')}{totals.owed > 0 ? ` · ${totals.submitted} of ${totals.owed} scorecards submitted (${pct(totals.submitted / totals.owed)})` : ''}</>
        )}
      </p>
      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <Input leadingIcon={Search} value={query} onChange={e => setQuery(e.target.value)} placeholder="Role, kit, interviewer, recruiter or candidate" aria-label="Filter interviews" wrapperClassName="md:w-80" />
        {hasCompleted && (
          <div className="flex flex-wrap gap-2">
            <Chip selected={missingOnly} onClick={() => setMissingOnly(v => !v)}>Missing scorecard</Chip>
            <Chip selected={last7} onClick={() => setLast7(v => !v)}>Last 7 days</Chip>
          </div>
        )}
      </div>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">Nothing matches.</p> : (
        <div className="overflow-x-auto scroll-fade-x">
        <CandidateNamesScope candidateIds={visibleCandidateIds}>
        <DataTableV2<InterviewLedgerRow>
          columns={columns.map(c => ({ ...c, headerClass: '!whitespace-normal [&>span]:flex-wrap' }))}
          data={table.pageRows}
          pagination={table.pagination}
          keyExtractor={r => r.eventId}
          noEvidence="This table is the evidence: one row per record, with the Greenhouse link on each."
          sortColumn={sortColumn}
          sortDirection={sortDirection}
          onSort={(c, d) => { setSortColumn(c); setSortDirection(d); }}
          density="compact"
          caption={drill.title}
          rowLabel={r => `${r.reqTitle}, ${when(r)}`}
          mobileCards={{ titleKey: 'role', primaryKeys: ['when', 'candidate', 'scorecards'], disclosureLabel: 'Panel and details', mobilePageSize: 10 }}
          minWidth="640px"
        />
        </CandidateNamesScope>
        </div>
      )}
    </div>
  );
}

function PeopleTable({ rows, mask, onPick, onLeave }: { rows: InterviewerRow[]; mask: Mask; onPick: (row: InterviewerRow) => void; /** Closes the drawer as a name opens its page. */ onLeave: () => void }) {
  const [sort, setSort] = useState<{ column: string; direction: SortDirection }>({ column: 'interviews', direction: 'desc' });
  const sorted = useMemo(() => {
    const dir = sort.direction === 'asc' ? 1 : -1;
    if (sort.column === 'name') return [...rows].sort((a, b) => byName(mask(a.name, 'name'), mask(b.name, 'name')) * dir);
    const val = (r: InterviewerRow): number | null => {
      switch (sort.column) {
        case 'hours': return r.volume.period.hours === 0 && r.volume.period.hoursUnknown > 0 ? null : r.volume.period.hours;
        case 'share': return r.volume.period.share ?? null;
        case 'scorecards': return r.quality.completionRate ?? null;
        case 'latency': return r.quality.latencyMedianHours ?? null;
        case 'last': return r.capacity.daysSinceLast ?? null;
        default: return r.volume.period.interviews;
      }
    };
    // Unknown values sit last whichever way the column is sorted.
    return [...rows].sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (va == null || vb == null) return va == null && vb == null ? byName(a.name, b.name) : va == null ? 1 : -1;
      return (va - vb) * dir || byName(a.name, b.name);
    });
  }, [rows, sort, mask]);
  const table = useTablePagination(sorted);
  const columns: DataTableColumn<InterviewerRow>[] = [
    // The name opens the person's Interviewer view; the rest of the row opens their interviews here.
    { key: 'name', header: 'Interviewer', sortable: true, render: r => <span className="text-sm font-medium text-foreground"><OverlayEntityLink kind="interviewer" id={r.interviewerId} from="Interviewers" onLeave={onLeave}>{mask(r.name, 'name')}</OverlayEntityLink>{r.isHiringManager && <span className="ml-1 text-xs text-muted-foreground">HM</span>}</span> },
    { key: 'interviews', header: 'Interviews', align: 'right', sortable: true, width: '100px', cellClass: 'tabular-nums', render: r => r.volume.period.interviews },
    { key: 'hours', header: 'Hours', align: 'right', sortable: true, width: '80px', cellClass: 'tabular-nums text-muted-foreground', title: 'Booked lengths, plus estimates for interviews held with no booked length. Interviews of unknown length are left out and counted below.', render: r => <>{r.volume.period.hours === 0 && r.volume.period.hoursUnknown > 0 ? NA : `${one(r.volume.period.hours)}h`}{r.volume.period.hoursEstimated > 0 && <span className="block text-micro">{one(r.volume.period.hoursEstimated)}h est.</span>}{r.volume.period.hoursUnknown > 0 && <span className="block text-micro">{r.volume.period.hoursUnknown} of unknown length</span>}</> },
    { key: 'share', header: 'Share', align: 'right', sortable: true, width: '80px', cellClass: 'tabular-nums text-muted-foreground', render: r => pct(r.volume.period.share) },
    { key: 'scorecards', header: 'Scorecards', align: 'right', sortable: true, width: '100px', cellClass: 'tabular-nums', render: r => pct(r.quality.completionRate) },
    { key: 'latency', header: 'Latency', align: 'right', sortable: true, width: '90px', cellClass: 'tabular-nums', render: r => r.quality.latencyMedianHours == null ? NA : `${Math.round(r.quality.latencyMedianHours)}h` },
    { key: 'last', header: 'Last', align: 'right', sortable: true, width: '70px', cellClass: 'tabular-nums text-muted-foreground', render: r => r.capacity.daysSinceLast == null ? NA : `${r.capacity.daysSinceLast}d` },
  ];
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Choose a person to see their interviews.</p>
      <DataTableV2<InterviewerRow>
        columns={columns}
        data={table.pageRows}
        pagination={table.pagination}
        keyExtractor={r => r.interviewerId}
        onRowClick={onPick}
        sortColumn={sort.column}
        sortDirection={sort.direction}
        onSort={(column, direction) => setSort({ column, direction })}
        density="compact"
        caption="Interviewers in this group"
        rowLabel={r => mask(r.name, 'name')}
        mobileCards={{ titleKey: 'name', primaryKeys: ['interviews', 'hours', 'scorecards'], disclosureLabel: 'More', mobilePageSize: 10 }}
        minWidth="640px"
      />
    </div>
  );
}
