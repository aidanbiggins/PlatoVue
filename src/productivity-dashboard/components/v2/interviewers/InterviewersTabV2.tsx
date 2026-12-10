/**
 * InterviewersTabV2 — interviewer load, in five questions:
 *   who carries it and is it concentrated; is it degrading scorecards; what
 *   is booked and where will it break; who is trained and idle; what does
 *   it cost in hours.
 *
 * One table (interviewerLoadService), four views over it. The Org view
 * carries no names — it is the screen a CPO reads. Everything else is the
 * same rows filtered and re-sorted for the person looking.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { INTERVIEWERS_TILE_HELP } from '../kpiTileHelp';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { format, startOfDay } from 'date-fns';
import { CalendarDays, CalendarX, Users } from 'lucide-react';
import { SubViewHeader } from '../SubViewHeader';
import { KPICardV2 } from '../KPICardV2';
import { MobileKpiGrid } from '../MobileKpiGrid';
import { EmptyStateV2 } from '../EmptyStateV2';
import { LabelTitle } from '../HeadingsV2';
import { Button, Badge, Select, Notice, ViewSwitch } from '../../common/controls';
import type { HelpContent } from '../../common/HelpDrawer';
import { InterviewerDrillDrawer } from './InterviewerDrillDrawer';
import { OverBudgetSection, FragilitySection } from './sections';
import { ChaseList } from './ChaseList';
import { ReschedulesView, rescheduleEvidenceRequest } from './ReschedulesView';
import { RecordingsView } from './RecordingsView';
import { INTERVIEW_RECORDINGS_HELP } from '../../../help/pageHelp/recordings';
import { useEvidence } from '../evidence';
import type { RescheduleItem } from '../../../services/rescheduleReportService';
import { calendarInterviewerPath } from '../../../routes/entityPaths';
import { EntityLink } from '../common/EntityLink';
import { PERSON_LINE_ATTR, usePersonLine } from '../common/personLine';
import { bookedRows, forInterviewer, hostedEvidenceRequest, hostedFor, owedRows, periodRows, trailingRows, type Drill, type LedgerEmphasis } from './drill';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { NA, formatDate, formatDateRange } from '../format';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useMask } from '../../../contexts/DataMaskingContext';
import {
  type FairnessSummary,
  type InterviewLedgerRow,
  type InterviewerLoadReport,
  type InterviewerRow,
  type OverBudgetAlert,
  type PanelFragility,
} from '../../../services/interviewerLoadService';

import { useInterviewerLoadReport } from '../../../hooks/useInterviewerLoadReport';
import { useTablePagination } from '../../../hooks/useTablePagination';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useSoWhatRegister } from '../../../hooks/useSoWhat';
import { buildInterviewerFactPack } from '../../../services/reportFactPacks';
import { RiseIn } from '../RiseIn';
import { relatedPages } from '../pageMeta';
import { lacksInterviewRecords, NO_INTERVIEW_RECORDS } from '../../../services/interviewCalendarService';
import { anyHostedStep } from '../../../services/interviewSteps';

type View = 'org' | 'coordinator' | 'recruiter' | 'self' | 'reschedules' | 'recordings';
const VIEW_OPTIONS: Array<{ value: View; label: string }> = [
  { value: 'org', label: 'Org' },
  { value: 'coordinator', label: 'Coordinator' },
  { value: 'recruiter', label: 'Recruiter' },
  { value: 'self', label: 'Interviewer' },
  { value: 'reschedules', label: 'Reschedules' },
  { value: 'recordings', label: 'Recordings' },
];

const pct = (n: number | null | undefined) => (n == null ? NA : `${Math.round(n * 100)}%`);
const one = (n: number | null | undefined) => (n == null ? NA : (Math.round(n * 10) / 10).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
/** Hours to one decimal; none at all reads "0h", not "0.0h". */
const hrs = (n: number | null | undefined) => (n == null ? NA : n === 0 ? '0h' : `${one(n)}h`);
/** Names and titles in reading order: "Role 2" before "Role 10". */
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const signedPct = (n: number | null) => (n == null ? NA : `${n > 0 ? '+' : ''}${Math.round(n * 100)} pts`);

type Mask = (v: string, k: 'name') => string;
type OpenDrill = (drill: Drill) => void;

/** What Hosted counts: the one sentence the help drawer, the tile and the column share. */
const HOSTED_HELP = INTERVIEWERS_TILE_HELP.hosted;

/** A person's hosted sittings in the date range, in the shared evidence drawer. */
function openHostedFor(report: InterviewerLoadReport, row: InterviewerRow, mask: Mask, openEvidence: ReturnType<typeof useEvidence>['openEvidence']) {
  const rows = hostedFor(report.hosted, row.interviewerId, report.period.start, report.period.end);
  openEvidence(hostedEvidenceRequest(`${mask(row.name, 'name')} · hosted`, `Steps that expect no scorecard this person covered, held in ${formatDateRange(report.period.start, report.period.end)}.`, rows));
}

/** Hours with no known length behind them read NA, never "0h". */
const knownHrs = (hours: number, unknown: number) => (hours === 0 && unknown > 0 ? NA : hrs(hours));
/** " · 2.5h estimated · 3 of unknown length", or nothing when every length is booked. */
const hoursNote = (estimated: number, unknown: number) =>
  `${estimated > 0 ? ` · ${hrs(estimated)} estimated` : ''}${unknown > 0 ? ` · ${unknown} of unknown length` : ''}`;
/** The same note in brackets, to sit beside the one figure it describes: " (2.5h estimated · 3 of unknown length)". */
const hoursNoteFor = (estimated: number, unknown: number) => {
  const note = hoursNote(estimated, unknown).slice(3);
  return note ? ` (${note})` : '';
};
/** " · 2 of unknown length" when some lengths behind a figure are unknown. */
const unknownNote = (unknown: number) => (unknown > 0 ? ` · ${unknown} of unknown length` : '');

/** A row's hours, with how much of it is estimated on a second line. */
function HoursCell({ hours, estimated, unknown }: { hours: number; estimated: number; unknown: number }) {
  return (
    <>
      {knownHrs(hours, unknown)}
      {estimated > 0 && <span className="block text-micro">{hrs(estimated)} est.</span>}
      {unknown > 0 && <span className="block text-micro">{unknown} of unknown length</span>}
    </>
  );
}

/** The drills every view shares: a person's rows, a req's rows, a person's booked week. */
function drillsFor(report: InterviewerLoadReport, mask: Mask) {
  const period = periodRows(report.ledger, report.period);
  const range = formatDateRange(report.period.start, report.period.end);
  return {
    period,
    range,
    person: (row: InterviewerRow): Drill => ({
      kind: 'ledger',
      title: mask(row.name, 'name'),
      description: `Interviews sat in ${range}, with this person's scorecard on each.`,
      rows: forInterviewer(period, row.interviewerId),
      interviewerId: row.interviewerId,
      emphasis: 'scorecards',
    }),
    personBooked: (row: { interviewerId: string; name: string }, days: number): Drill => ({
      kind: 'ledger',
      title: `${mask(row.name, 'name')} · booked`,
      description: `Interviews on the calendar in the next ${days} days.`,
      rows: forInterviewer(bookedRows(report.ledger, days, report.asOf), row.interviewerId),
      interviewerId: row.interviewerId,
      emphasis: 'booked',
    }),
    overBudget: (a: OverBudgetAlert): Drill => ({
      kind: 'ledger',
      title: `${mask(a.name, 'name')} · this week`,
      description: `${hrs(a.bookedHours)} booked against a ${hrs(a.budgetHours)} budget.`,
      rows: forInterviewer(bookedRows(report.ledger, 7, report.asOf), a.interviewerId),
      interviewerId: a.interviewerId,
      emphasis: 'booked',
    }),
    req: (f: PanelFragility): Drill => ({
      kind: 'ledger',
      title: f.reqTitle,
      description: `Interviews in ${range} and still on the calendar for this req.`,
      rows: report.ledger.filter(r => r.reqId === f.reqId && (r.status === 'upcoming' || (r.status === 'completed' && period.includes(r)))),
    }),
  };
}

export function InterviewersTabV2() {
  const { state, bookedKits, hiringDataStore, rawDataStore } = useDashboard();
  const { mask } = useMask();
  // A link to one person (the calendar's interviewer names):
  // ?view=self&person=<id>. Read once per person, so it opens their view on
  // arrival and never fights the picker afterwards. Page-owned: no master
  // filter is touched.
  const [searchParams, setSearchParams] = useSearchParams();
  const [view, setViewState] = useState<View>(() => {
    const linked = searchParams.get('view');
    return VIEW_OPTIONS.some(o => o.value === linked) ? (linked as View) : 'org';
  });
  const [selfId, setSelfIdState] = useState<string>('');
  const linkedPerson = searchParams.get('view') === 'self' ? searchParams.get('person') : null;
  const linkedPersonLine = usePersonLine(linkedPerson);
  const appliedPerson = useRef<string | null>(null);
  useEffect(() => {
    if (!linkedPerson || appliedPerson.current === linkedPerson) return;
    appliedPerson.current = linkedPerson;
    setViewState('self');
    setSelfIdState(linkedPerson);
  }, [linkedPerson]);
  // The address follows the chosen view and person, so a reload or a shared
  // link opens the same screen. The person is kept only on the Interviewer view.
  const writeUrl = (nextView: View, nextPerson: string) => {
    if (nextView === 'self' && nextPerson) appliedPerson.current = nextPerson;
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('view', nextView);
      if (nextView === 'self' && nextPerson) next.set('person', nextPerson); else next.delete('person');
      return next;
    }, { replace: true });
  };
  const setView = (next: View) => { setViewState(next); writeUrl(next, selfId); };
  const setSelfId = (next: string) => { setSelfIdState(next); writeUrl(view, next); };
  const [drill, setDrill] = useState<Drill | null>(null);
  const isMobile = useIsMobile();
  const [sortColumn, setSortColumn] = useState<string>('interviews');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  const { requisitions, candidates, events, users, config } = state.dataStore;
  const noInterviewRecords = useMemo(() => lacksInterviewRecords(rawDataStore?.events), [rawDataStore?.events]);
  // The org's switch for scorecard-only interviews (Settings › Counting rules); unset means on.
  const countScorecardOnlyInterviews = config.countScorecardOnlyInterviews ?? true;
  const timezone = config.timezone;
  const interviewSteps = config.interviewSteps;
  const loadConfig = useMemo(() => ({ countScorecardOnlyInterviews, timezone, interviewSteps }), [countScorecardOnlyInterviews, timezone, interviewSteps]);
  // Interview lengths are estimated from the whole store (before the source
  // filter), so a person has one estimate on every page; the store crosses
  // only when a source filter makes the view a slice.
  const storeEvents = hiringDataStore && hiringDataStore.events !== events ? hiringDataStore.events : undefined;
  const storeCandidates = storeEvents ? hiringDataStore?.candidates : undefined;
  const { report, measuring, error, retry } = useInterviewerLoadReport({ requisitions, candidates, events, users, filters: state.filters, config: loadConfig, greenhouseAppHost: config.greenhouseAppHost ?? null, bookedKits, storeEvents, storeCandidates }, state.datasetEpoch);

  const rows = useMemo(() => {
    if (!report) return [];
    const val = (r: InterviewerRow): number => {
      switch (sortColumn) {
        case 'i7': return r.volume.last7.interviews;
        case 'hosted': return r.volume.period.hosted;
        case 'hours': return r.volume.period.hours;
        case 'share': return r.volume.period.share ?? -1;
        case 'booked': return r.booked.next14.hours;
        case 'used': return r.capacity.usedPct ?? -1;
        case 'completion': return r.quality.completionRate ?? -1;
        case 'latency': return r.quality.latencyMedianHours ?? -1;
        case 'over48': return r.quality.overBadPct ?? -1;
        case 'depth': return r.quality.depthMedianWords ?? -1;
        case 'skew': return r.quality.skew ?? -99;
        case 'idle': return r.capacity.daysSinceLast ?? -1;
        case 'resched': return r.reliability.rescheduled ?? -1;
        default: return r.volume.period.interviews;
      }
    };
    const dir = sortDirection === 'asc' ? 1 : -1;
    // Names sort as shown (masked when masking is on).
    if (sortColumn === 'name') return [...report.interviewers].sort((a, b) => byName(mask(a.name, 'name'), mask(b.name, 'name')) * dir);
    return [...report.interviewers].sort((a, b) => (val(a) - val(b)) * dir || byName(a.name, b.name));
  }, [report, sortColumn, sortDirection, mask]);
  const interviewerTable = useTablePagination(rows, 25, [sortColumn, sortDirection, mask]);

  const self = report?.interviewers.find(r => r.interviewerId === selfId) ?? null;
  // The linked person sat and was booked on nothing in the current filters
  // and date range, so the report has no row for them: say so, never a blank.
  const linkedOutOfScope = !!report && view === 'self' && !!linkedPerson && selfId === linkedPerson && !self;
  // Named from the loaded users, so the notice says who it is about.
  const linkedName = linkedOutOfScope ? (users.find(u => u.user_id === linkedPerson)?.name ?? null) : null;
  const drills = useMemo(() => (report ? drillsFor(report, mask) : null), [report, mask]);
  // Who has a recruiter page to open, as the calendar decides it: a scheduler's name links only then.
  const recruiterPageIds = useMemo(() => new Set((state.overview?.recruiterSummaries ?? []).map(r => r.recruiterId)), [state.overview?.recruiterSummaries]);
  // The Rescheduled column opens the interviews it counted, the same drawer
  // as that person's row in the Reschedules view (by Interviewer).
  const { openEvidence } = useEvidence();
  // Hosted steps (a lunch, a walk-out) get their column and tile only once an
  // admin has answered a step that way; until then the page is as it was.
  const showHosted = !!report && anyHostedStep(report.config.interviewSteps);
  const openReschedules = (row: InterviewerRow) => {
    if (!report) return;
    // The cell's own population: interviews (no recruiter screens) that moved
    // or were rebooked, so the rows equal the number clicked.
    const rs = report.interviewerReschedules;
    const byId = new Map(rs.items.map(i => [i.eventId, i]));
    const ids = rs.by.interviewer.find(b => b.key === row.interviewerId)?.eventIds ?? [];
    const items = ids.map(id => byId.get(id)).filter((i): i is RescheduleItem => !!i && i.moves > 0);
    openEvidence(rescheduleEvidenceRequest(report, `${mask(row.name, 'name')} · rescheduled`, `Interviews (recruiter screens not included) on this person's panel starting in ${formatDateRange(rs.period.start, rs.period.end)} (tracked weeks) that were moved or rebooked.`, items));
  };

  // "So what?" copilot — the numbers on this screen, in its own words.
  const soWhatFactPack = useMemo(() => (report ? buildInterviewerFactPack(report, view, self, mask, state.filters) : null), [report, view, self, mask, state.filters]);
  useSoWhatRegister(soWhatFactPack);

  const columns: DataTableColumn<InterviewerRow>[] = [
    // The name opens the person's Interviewer view; the rest of the row opens their interviews.
    { key: 'name', header: 'Interviewer', sortable: true, render: r => <span className="flex min-w-0 items-baseline"><EntityLink kind="interviewer" id={r.interviewerId} from="Interviewers" className="min-w-0 text-sm font-medium text-foreground"><span className="block min-w-0 truncate" title={mask(r.name, 'name')}>{mask(r.name, 'name')}</span></EntityLink>{r.isHiringManager && <span className="ml-1 shrink-0 text-xs text-muted-foreground">HM</span>}</span> },
    { key: 'interviews', header: 'Interviews', align: 'right', sortable: true, width: '92px', cellClass: 'tabular-nums', title: 'Interviews sat in the date range', render: r => r.volume.period.interviews },
    { key: 'i7', header: '7d', align: 'right', sortable: true, width: '60px', cellClass: 'tabular-nums text-muted-foreground', title: 'Interviews sat in the last seven days', render: r => r.volume.last7.interviews },
    ...(showHosted ? [{
      key: 'hosted', header: 'Hosted', align: 'right' as const, sortable: true, width: '80px', cellClass: 'tabular-nums text-muted-foreground', title: HOSTED_HELP,
      render: (r: InterviewerRow) => (
        <button
          type="button"
          aria-label={`Hosted for ${mask(r.name, 'name')}: ${r.volume.period.hosted}`}
          onClick={e => { e.stopPropagation(); openHostedFor(report!, r, mask, openEvidence); }}
          className="inline-flex items-center justify-end min-h-[44px] min-w-[44px] -my-2 px-1 rounded-md tabular-nums hover:bg-muted/50 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {r.volume.period.hosted}
        </button>
      ),
    }] : []),
    { key: 'hours', header: 'Hours', align: 'right', sortable: true, width: '80px', cellClass: 'tabular-nums text-muted-foreground', title: 'Booked interview lengths in the date range. An interview held with no booked length counts at this person\'s median booked length for that stage, or the org\'s; the second line is how much is estimated. No prep or debrief allowance.', render: r => <HoursCell hours={r.volume.period.hours} estimated={r.volume.period.hoursEstimated} unknown={r.volume.period.hoursUnknown} /> },
    { key: 'share', header: 'Share', align: 'right', sortable: true, width: '76px', cellClass: 'tabular-nums text-muted-foreground', title: 'This person\'s share of all interviewer-interviews in the date range', render: r => pct(r.volume.period.share) },
    { key: 'booked', header: 'Booked 14d', align: 'right', sortable: true, width: '88px', cellClass: 'tabular-nums', title: 'Hours on the calendar in the next two weeks', render: r => hrs(r.booked.next14.hours) },
    { key: 'used', header: 'Budget used', align: 'right', sortable: true, width: '96px', cellClass: 'tabular-nums', title: 'Mean weekly hours over the last four weeks ÷ default budget. Estimated lengths are included, and the line below says how many of those hours are estimated. Interviews of unknown length are left out and counted below; when every one is unknown, budget used is unknown.', render: r => <span className={r.capacity.usedPct != null && r.capacity.usedPct > 1 ? 'text-destructive' : ''}>{pct(r.capacity.usedPct)}{r.capacity.hours4Estimated > 0 && <span className="block text-micro text-muted-foreground">{hrs(r.capacity.hours4Estimated)} est.</span>}{r.capacity.hours4Unknown > 0 && <span className="block text-micro text-muted-foreground">{r.capacity.hours4Unknown} of unknown length</span>}</span> },
    { key: 'completion', header: 'Scorecards', align: 'right', sortable: true, width: '100px', cellClass: 'tabular-nums', title: 'Submitted ÷ owed, in the date range', render: r => pct(r.quality.completionRate) },
    { key: 'latency', header: 'Latency', align: 'right', sortable: true, width: '90px', cellClass: 'tabular-nums', title: 'Median hours from interview end to scorecard', render: r => r.quality.latencyMedianHours == null ? NA : <span className={r.quality.latencyMedianHours > report!.config.latencyBadHours ? 'text-destructive' : r.quality.latencyMedianHours <= report!.config.latencyGoodHours ? 'text-success' : ''}>{Math.round(r.quality.latencyMedianHours)}h</span> },
    { key: 'over48', header: report ? `>${report.config.latencyBadHours}h` : '>48h', align: 'right', sortable: true, width: '70px', cellClass: 'tabular-nums text-muted-foreground', title: `Share of scorecards later than ${report ? report.config.latencyBadHours : 48} hours`, render: r => pct(r.quality.overBadPct) },
    { key: 'depth', header: 'Depth', align: 'right', sortable: true, width: '80px', cellClass: 'tabular-nums text-muted-foreground', title: 'Median words of free-text answers', render: r => r.quality.depthMedianWords == null ? NA : `${Math.round(r.quality.depthMedianWords)}w` },
    { key: 'skew', header: 'Skew', align: 'right', sortable: true, width: '84px', cellClass: 'tabular-nums', title: 'How much more or less often this interviewer passes candidates than their fellow panelists did on the same candidates. Blank until five decided scorecards.', render: r => <span className={r.quality.skew != null && Math.abs(r.quality.skew) >= 0.25 ? 'text-warning' : 'text-muted-foreground'}>{signedPct(r.quality.skew)}</span> },
    { key: 'idle', header: 'Last', align: 'right', sortable: true, width: '70px', cellClass: 'tabular-nums text-muted-foreground', title: 'Days since last interview', render: r => r.capacity.daysSinceLast == null ? NA : `${r.capacity.daysSinceLast}d` },
    {
      key: 'resched', header: 'Rescheduled', align: 'right', sortable: true, width: '104px', cellClass: 'tabular-nums text-muted-foreground',
      title: 'Interviews on this person\'s panel, starting in the date range, that were moved or rebooked (tracked weeks only; see Reschedules). Select a count to see the interviews.',
      // Unknown, never 0: none of this person's interviews in the range falls in a tracked week.
      render: r => r.reliability.rescheduled == null ? (
        <span title={`Not known: none of this person's interviews in the date range starts in a tracked week (${report ? `from ${formatDate(report.reschedules.firstTrackedWeek)}` : 'since tracking began'}) up to today`}>{NA}</span>
      ) : (
        <button
          type="button"
          aria-label={`Rescheduled interviews for ${mask(r.name, 'name')}: ${r.reliability.rescheduled}`}
          onClick={e => { e.stopPropagation(); openReschedules(r); }}
          className="inline-flex items-center justify-end min-h-[44px] min-w-[44px] -my-2 px-1 rounded-md tabular-nums hover:bg-muted/50 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {r.reliability.rescheduled}
        </button>
      ),
    },
  ];

  // The period is the master date range, which its filter chip already
  // names, except when the range runs past today: the report then stops at
  // today, so the header says that one fact (calendar days, not clock times).
  const rangeEnd = state.filters?.dateRange?.endDate;
  const periodEndsEarly = !!report && !!rangeEnd && startOfDay(report.period.end) < startOfDay(rangeEnd);

  return (
    <RiseIn className="space-y-4 md:space-y-6" deps={[view]}>
      <SubViewHeader
        title="Interviewers"
        related={relatedPages('diagnose:interviewers')}
        navId="diagnose:interviewers"
        notice={periodEndsEarly ? <p className="text-xs text-muted-foreground">Period ends today, {formatDate(report!.period.end)}</p> : null}
        helpContent={interviewerHelp(report)}
      />

      {/* The view is a row under the title, not a card of its own; the
          person picker joins it when a view is about one person. On a phone
          the five views are one picker (a track of five scrolled sideways
          and hid the last), and the person picker shares its row. */}
      <div className={isMobile ? 'flex items-center gap-2' : 'flex flex-col gap-3 md:flex-row md:items-center'}>
        {isMobile ? (
          // Wide enough for "Coordinator" and "Reschedules" beside the chevron.
          <div className={view === 'self' && report ? 'w-[9.5rem] shrink-0' : 'w-full'}>
            <ViewSwitch ariaLabel="Interviewer view" label="View" options={VIEW_OPTIONS} value={view} onChange={setView} />
          </div>
        ) : (
          <ViewSwitch ariaLabel="Interviewer view" label="View" options={VIEW_OPTIONS} value={view} onChange={setView} />
        )}
        {view === 'self' && report && (
          <div className={isMobile ? 'min-w-0 flex-1' : 'min-w-0 md:w-72'}>
            <span id="interviewer-picker-label" className="sr-only">Interviewer</span>
            <Select
              id="interviewer-picker"
              labelledBy="interviewer-picker-label"
              allowEmpty
              // Beside the view picker a phone has about 118px of 16px text at
              // 360: "Pick a person" fits (103px), "Choose a person" (129px) does not.
              placeholder={isMobile ? 'Pick a person' : 'Choose an interviewer…'}
              value={selfId}
              onChange={setSelfId}
              options={[...report.interviewers]
                .sort((a, b) => byName(a.name, b.name))
                .map(r => ({ value: r.interviewerId, label: mask(r.name, 'name') }))}
            />
          </div>
        )}
      </div>

      {noInterviewRecords ? (
        <div className="glass-panel px-6">
          <EmptyStateV2 icon={CalendarX} title={NO_INTERVIEW_RECORDS.title} description={NO_INTERVIEW_RECORDS.description} />
        </div>
      ) : !report ? (
        <div className="glass-panel p-6 text-sm text-muted-foreground" aria-busy={measuring}>
          {measuring ? <span role="status">Measuring interviewer load…</span> : error ? (
            <div role="alert" className="space-y-3">
              <p>{error}</p>
              <Button variant="secondary" onClick={retry}>Try again</Button>
            </div>
          ) : 'No interview records in the loaded data.'}
        </div>
      ) : view !== 'reschedules' && view !== 'recordings' && nothingToShow(report, view) ? (
        // No load in any view: one empty state, hoisted above the view
        // switch so the Coordinator, Recruiter and Interviewer views never
        // print "Nothing to chase" or "every kit has 3 active interviewers"
        // over interviews that name no interviewer. Reschedules needs no
        // interviewer and keeps its own page.
        <>
          <NoLoadState report={report} range={drills!.range} onDrill={setDrill} />
          <InterviewerDrillDrawer drill={drill} report={report} mask={mask} onClose={() => setDrill(null)} onPickPerson={r => setDrill(drills!.person(r))} onPickPanel={f => setDrill(drills!.req(f))} onPickOverBudget={a => setDrill(drills!.overBudget(a))} />
        </>
      ) : (
        <>
          {view === 'org' && <OrgView report={report} drills={drills!} onDrill={setDrill} />}
          {view === 'coordinator' && <CoordinatorView report={report} mask={mask} drills={drills!} onDrill={setDrill} />}
          {view === 'recruiter' && <RecruiterView report={report} mask={mask} drills={drills!} onDrill={setDrill} />}
          {linkedOutOfScope && <Notice tone="warning" compact>{linkedName ? (linkedPersonLine[PERSON_LINE_ATTR] ? <span {...linkedPersonLine}>{mask(linkedName, 'name')}</span> : mask(linkedName, 'name')) : 'This interviewer'} has no interviews on roles in your current filters and date range, so there are no numbers to show for them. Widen the date range or clear a filter.</Notice>}
          {view === 'self' && !linkedOutOfScope && <SelfView row={self} report={report} mask={mask} drills={drills!} onDrill={setDrill} onHosted={showHosted ? r => openHostedFor(report, r, mask, openEvidence) : undefined} />}
          {view === 'reschedules' && <ReschedulesView report={report} mask={mask} recruiterPageIds={recruiterPageIds} />}
          {view === 'recordings' && <RecordingsView report={report} mask={mask} />}

          {view !== 'org' && view !== 'recordings' && (
            <section>
              <LabelTitle className="mb-3 pb-2 border-b border-border/50 flex items-center gap-2"><Users className="w-4 h-4 text-muted-foreground" aria-hidden="true" />Every interviewer</LabelTitle>
              <DataTableV2<InterviewerRow>
                columns={columns}
                data={interviewerTable.pageRows}
                pagination={interviewerTable.pagination}
                keyExtractor={r => r.interviewerId}
                onRowClick={r => setDrill(drills!.person(r))}
                sortColumn={sortColumn}
                sortDirection={sortDirection}
                onSort={(c, d) => { setSortColumn(c); setSortDirection(d); }}
                density="compact"
                caption="Interviewer volume, booked load, budget, scorecard quality and idle time"
                rowLabel={r => mask(r.name, 'name')}
                mobileCards={{ titleKey: 'name', primaryKeys: ['interviews', 'booked', 'completion', 'latency'], disclosureLabel: 'All measures', mobilePageSize: 8 }}
                minWidth={showHosted ? '1370px' : '1290px'}
                emptyState={<NoInterviewerRows report={report} />}
              />
            </section>
          )}

          <InterviewerDrillDrawer drill={drill} report={report} mask={mask} onClose={() => setDrill(null)} onPickPerson={r => setDrill(drills!.person(r))} onPickPanel={f => setDrill(drills!.req(f))} onPickOverBudget={a => setDrill(drills!.overBudget(a))} />
        </>
      )}
    </RiseIn>
  );
}

/**
 * The method, in the header's help drawer: what each number is, where it
 * comes from, and what is a default rather than a measurement. The report
 * pages keep their method in one place; this was a "Show your work" drawer.
 */
function interviewerHelp(report: InterviewerLoadReport | null): HelpContent {
  const c = report?.config ?? null;
  return {
    whatYouSee: 'Who carries the interview load, how evenly it is shared, whether scorecards come back on time, and what is booked ahead. The Org view carries no names; the Coordinator, Recruiter and Interviewer views are the same rows for the person looking. Volume, hours and scorecards are measured over the date range, with the last seven days beside them; booked load looks four weeks ahead from today. All master filters apply.',
    howItWorks: (
      <div>
        <Def k="Interviews" v="Completed interview records from the ATS. The organization total counts each panel once; a person's row counts the interviews they attended. Recruiter screens are recruiter load and are not counted here. An interview recorded by scorecard only (a scorecard filed with no interview scheduled in Greenhouse) counts as one interview, dated by the day the scorecard names, with an estimated length (see Hours). When several panelists file a card for the same unbooked interview step, the organization total counts it once. Settings › Counting rules turns this off. A booked interview with a scorecard filed for it counts as held even when Greenhouse never marked it done." />
        <Def k="Hours" v="The booked slot length. An interview held with no booked length counts at the interviewer's own median booked length for that stage, or the org's median when they have none. Every hours figure says how much of it is estimated, and each interview in the drawers says where its length came from. With nothing booked at that stage to go by, the length is unknown: the interview counts, its hours are left out. No prep or debrief allowance is added. Booked hours ahead are booked slot lengths only." />
        {report && anyHostedStep(report.config.interviewSteps) && <Def k="Hosted" v={HOSTED_HELP} />}
        <Def k="Booked" v="Interviews still on the calendar (INTERVIEW_SCHEDULED), by the week they fall in." />
        {c && <Def k="Budget used" v={`Mean weekly hours over the last four weeks ÷ budget. Interviews of unknown length are left out; when every one is unknown, budget used is unknown. Budgets are defaults — ${c.budgetHoursIc} h for individual contributors, ${c.budgetHoursHm} h for anyone who owns an open req — until a roster sets them.`} />}
        <Def k="Scorecards" v="Owed = interviews sat. Submitted = a FEEDBACK_SUBMITTED by the same person for the same candidate and interview step. Latency = hours from interview end to submission. Interviews recorded by scorecard only are outside all of this: no booking set the clock, so they are neither owed nor submitted and have no latency, and they are never chased." />
        <Def k="Concentration" v="The Gini index × 100, per week: 0 means interviews are spread evenly across everyone who interviews, 100 means one person sits every panel." />
        <Def k="Depth" v="Median word count of the free-text answers. Only the count is stored, never the text." />
        <Def k="Skew" v="This person's yes + strong_yes rate minus the rest of the panel's on the same candidates. Shown after five decided scorecards." />
        <Def k="Calibration" v="How often the recommendation matched the final outcome, over candidates who have one." />
        {c && <Def k="Active on a kit" v={`${c.kitActiveMinInterviews}+ interviews of that interview kit in ${c.kitWindowDays} days — a proxy for certification, which Greenhouse does not record. Interviews recorded by scorecard only count toward it, and toward panel fragility: the person demonstrably sat that kit.`} />}
        {c && <Def k="Fragile req" v={`An open req with an interview kit that fewer than ${c.kitActiveMinInterviews} people are active on.`} />}
        {c && <Def k="Did not happen" v={`A scheduled interview whose end passed ${c.staleScheduledHours}+ hours ago with no completion and no scorecard filed for it. Greenhouse has no cancelled state and cannot say who cancelled.`} />}
        <Def k="Recordings" v={[INTERVIEW_RECORDINGS_HELP.lead, ...INTERVIEW_RECORDINGS_HELP.points, ...(INTERVIEW_RECORDINGS_HELP.details ?? [])].join(' ')} />
        <Def k="Reschedules" v="An interview is rescheduled when its start moved while booked, or when it was booked again after Greenhouse cancelled the earlier booking for the same application and interview step (at least 12 hours from the cancelled slot, with an interviewer in common; closer slots are parallel slots of a split panel). Rate = moved or rebooked ÷ booked, by the week the interview starts. Scheduled by is the Greenhouse organizer. Moves are tracked since Sep 10, 2026; earlier weeks are not shown, and a move made before then is not counted even when the interview is later, so the first weeks shown may undercount. Rebookings are tracked once the sync has checked Greenhouse for cancellations; until then a cancel-and-rebook reads as a new interview. Whether an interviewer had declined before a move is known only for moves the sync recorded that way (otherwise shown as —)." />
      </div>
    ),
    whatToLookFor: c ? [
      'A top-10% share of half or more: the load rests on a few people, which is a fragility problem more than a load problem.',
      `Scorecard latency: under ${c.latencyGoodHours} hours is the target; over ${c.latencyBadHours} is a red flag.`,
      `Fragile panels: open reqs with an interview kit that fewer than ${c.kitActiveMinInterviews} people are active on.`,
    ] : [],
    watchOutFor: report?.caveats ?? [],
  };
}

function Def({ k, v }: { k: string; v: string }) {
  return (
    <div className="py-1.5 border-b border-border/40 last:border-0">
      <span className="text-foreground">{k}</span>
      <span className="text-muted-foreground"> — {v}</span>
    </div>
  );
}

type FunctionLoad = FairnessSummary['byFunction'][number];

/**
 * Nothing sat, nothing booked, nothing fragile, no weeks to chart. Every
 * view but Reschedules reads interviewer load, so every one of them shows
 * NoLoadState instead of tiles of zeros or a reassurance ("Nothing to
 * chase") that nothing was measured for.
 */
export function nothingToShow(report: InterviewerLoadReport, view?: View): boolean {
  const o = report.org;
  return o.interviews.period === 0 && o.interviews.last7 === 0 && o.fragileReqs === 0 && o.overBudgetThisWeek === 0
    && !report.interviewers.some(r => r.booked.next28.interviews > 0) && report.fairness.giniTrend.every(t => t.interviews === 0)
    // A hosted sitting (a lunch, a walk-out) is no load, but it is the record
    // of who covered it: the views with Every interviewer show it. The Org
    // view carries no Hosted figure, so it stays empty.
    && (view === 'org' || !report.hosted?.some(h => h.interviewerIds.length > 0));
}

/**
 * "None took place" only when that is true. Interviews held with no
 * interviewer recorded carry no load to show, so the page says how many there
 * were and opens them (the calendar shows one week at a time, so it cannot
 * check a 90-day count).
 */
function NoLoadState({ report, range, onDrill }: { report: InterviewerLoadReport; range: string; onDrill: OpenDrill }) {
  const navigate = useNavigate();
  const unattributedRows = report.noInterviewerLedger ?? [];
  const unattributed = unattributedRows.length;
  const noun = unattributed === 1 ? 'interview' : 'interviews';
  return (
    <div className="glass-panel px-6">
      <EmptyStateV2
        icon={CalendarX}
        title={unattributed > 0 ? `No interviewer load to show for ${range}` : `No interviews in ${range}`}
        description={unattributed > 0
          ? `${unattributed.toLocaleString()} ${noun} in the date range ${unattributed === 1 ? 'has' : 'have'} no interviewer recorded in Greenhouse.`
          : 'None took place in the date range, and none are booked for the next four weeks. Widen the date range, or check that interviews are being scheduled in Greenhouse.'}
        actions={
          <>
            {unattributed > 0 && (
              <Button
                variant="primary"
                onClick={() => onDrill({ kind: 'ledger', title: 'No interviewer recorded', description: `Interviews held in ${range} with nobody named on them in Greenhouse. They carry no load and owe no scorecard.`, rows: unattributedRows })}
              >
                {`See the ${unattributed.toLocaleString()} ${noun}`}
              </Button>
            )}
            <Button variant="secondary" icon={CalendarDays} onClick={() => navigate('/diagnose/interview-calendar')}>Open the interview calendar</Button>
          </>
        }
      />
    </div>
  );
}

/** The Every interviewer table with no rows: the cause, not "nothing matches the filters". */
function NoInterviewerRows({ report }: { report: InterviewerLoadReport }) {
  const unnamed = report.noInterviewerLedger?.length ?? 0;
  return unnamed > 0 ? (
    <EmptyStateV2
      size="sm"
      className="py-0"
      title="No interviewer is named on any interview in the range"
      description={`${unnamed.toLocaleString()} ${unnamed === 1 ? 'interview names' : 'interviews name'} no interviewer in Greenhouse, so there is no one to list.`}
    />
  ) : (
    <EmptyStateV2
      size="sm"
      className="py-0"
      title="No one sat or is booked for an interview in the range"
      description="Widen the date range, clear a filter, or check that interviews are being scheduled in Greenhouse."
    />
  );
}

/** No names. Hours, concentration, quality health, what is booked. Every tile and line opens its rows. */
function OrgView({ report, drills, onDrill }: { report: InterviewerLoadReport; drills: ReturnType<typeof drillsFor>; onDrill: OpenDrill }) {
  const o = report.org;
  const f = report.fairness;
  // Twelve weekly columns can never be 44px wide on a phone, so a phone
  // draws the same weeks as rows (oldest first), each a full-width tap.
  const isMobile = useIsMobile();
  const [fnSort, setFnSort] = useState<{ column: string; direction: SortDirection }>({ column: 'interviews', direction: 'desc' });
  const fnRows = useMemo(() => {
    const val = (b: FunctionLoad): number => (fnSort.column === 'people' ? b.interviewers : fnSort.column === 'top10' ? b.top10Share ?? -1 : b.interviews);
    const dir = fnSort.direction === 'asc' ? 1 : -1;
    return [...f.byFunction].sort((a, b) => (fnSort.column === 'fn' ? byName(a.fn, b.fn) * dir : (val(a) - val(b)) * dir || byName(a.fn, b.fn)));
  }, [f.byFunction, fnSort]);
  const { period, range } = drills;

  const trend = f.giniTrend.filter(t => t.gini !== null);
  const score = (g: number | null) => (g == null ? '–' : String(Math.round(g * 100)));
  const first = trend[0]?.gini ?? null;
  const last = trend[trend.length - 1]?.gini ?? null;
  const delta = first != null && last != null ? Math.round(last * 100) - Math.round(first * 100) : null;
  const trendText = trend.length >= 2 ? `${score(first)} → ${score(last)} over ${trend.length} weeks` : 'Not enough weeks yet';
  // The concentration chart in one sentence: direction first, then what it means.
  const concentrationLine = delta == null
    ? 'Not enough weeks yet to read a direction.'
    : delta >= 5
      ? `Up ${delta} points over ${trend.length} weeks: the same interviews are landing on fewer people.`
      : delta <= -5
        ? `Down ${Math.abs(delta)} points over ${trend.length} weeks: interviews are being shared more evenly.`
        : `Steady over ${trend.length} weeks: interviews are shared about as evenly as before.`;
  const ledger = (title: string, description: string, rows: InterviewLedgerRow[], emphasis?: LedgerEmphasis): Drill => ({ kind: 'ledger', title, description, rows, emphasis });
  const activePeople = report.interviewers.filter(r => r.volume.period.interviews > 0);
  const busiest = [...activePeople].sort((a, b) => b.volume.period.interviews - a.volume.period.interviews).slice(0, Math.max(1, Math.ceil(activePeople.length * 0.1)));
  // Scorecard discipline reads booked interviews only (owedRows): a recorded
  // interview's card is its record, not a submission, and sets no latency.
  const owed = owedRows(period);
  const withCard = owed.filter(r => r.scorecards.some(c => c.submittedAt));
  const fnColumns: DataTableColumn<FunctionLoad>[] = [
    { key: 'fn', header: 'Function', sortable: true, render: b => <span className="block min-w-0 truncate text-sm text-foreground" title={b.fn}>{b.fn}</span> },
    { key: 'interviews', header: 'Interviews', align: 'right', sortable: true, width: '92px', cellClass: 'tabular-nums', render: b => b.interviews.toLocaleString() },
    { key: 'people', header: 'People', align: 'right', sortable: true, width: '72px', cellClass: 'tabular-nums text-muted-foreground', title: 'Interviewers who sat at least one of these interviews', render: b => b.interviewers.toLocaleString() },
    { key: 'top10', header: 'Top-10% share', align: 'right', sortable: true, width: '112px', cellClass: 'tabular-nums', title: 'Share of these interviews sat by the busiest tenth of the people who sat them', render: b => <span className={b.top10Share != null && b.top10Share >= 0.5 ? 'text-warning' : ''}>{pct(b.top10Share)}</span> },
  ];
  return (
    <>
      <MobileKpiGrid mobileVisible={4} desktopCols="sm:grid-cols-2 lg:grid-cols-4">
        <KPICardV2 label="Interviews" value={o.interviews.period} subtitle={`in range · last 7d ${o.interviews.last7}${o.recordedByScorecard.period > 0 ? ` · ${o.recordedByScorecard.period} recorded by scorecard only` : ''}`} helpText="Completed interviews in the date range (one per panel, not per interviewer). Interviews recorded by scorecard only were never scheduled in Greenhouse; they count here, once per panel, with an estimated length when one can be worked out." onClick={() => onDrill(ledger('Interviews', `Completed interviews in ${range}.`, period))} />
        <KPICardV2 label="Interviewer hours" value={knownHrs(o.hours.period, o.hoursUnknown.period)} subtitle={`in range${hoursNoteFor(o.hoursEstimated.period, o.hoursUnknown.period)} · last 7d ${knownHrs(o.hours.last7, o.hoursUnknown.last7)}`} helpText="Each panelist's interview length, added up, in the date range. The length is the booked slot; an interview held with no booked length counts at the interviewer's own median booked length for that stage, or the org's. No prep or debrief allowance." onClick={() => onDrill(ledger('Interviewer hours', `Each panelist's interview length, added up, ${range}. Longest first. ~ marks an estimated length.`, period, 'hours'))} />
        <KPICardV2 label="Active interviewers" helpText={INTERVIEWERS_TILE_HELP.activeInterviewers} value={o.activeInterviewers} subtitle="in range" onClick={() => onDrill({ kind: 'people', title: 'Active interviewers', description: `Everyone who sat at least one panel in ${range}.`, rows: activePeople })} />
        <KPICardV2 label="Top-10% share" value={pct(f.top10Share)} subtitle={f.gini == null ? 'No interviews in range' : `concentration ${score(f.gini)} · ${trendText}`} accent={f.top10Share != null && f.top10Share >= 0.5 ? 'warning' : undefined} helpText="Share of all interviews sat by the busiest tenth of interviewers. Half or more is a fragility problem, not a load problem. Concentration is a 0–100 score (the Gini index × 100): 0 means interviews are spread evenly across everyone who interviews, 100 means one person sits every panel." onClick={() => onDrill({ kind: 'people', title: 'The busiest tenth', description: `${busiest.length} of ${activePeople.length} interviewers sat ${pct(f.top10Share)} of interviewer-interviews in ${range}.`, rows: busiest })} />
        <KPICardV2 label="Scorecards submitted" value={pct(o.scorecardCompletion)} subtitle={o.scorecardCompletion == null ? 'none owed in range' : report.skippedOnClosed.count > 0 ? `of those owed in range · ${report.skippedOnClosed.count} never written on candidates since closed` : 'of those owed in range'} helpText="One scorecard per interviewer per interview. Scorecards never written on candidates who have since been closed still count against the rate — they are the calibration you did not get — but they are not chased." onClick={() => onDrill(ledger('Scorecards', `One scorecard is owed per interviewer per interview, ${range}. Missing first.`, owed, 'scorecards'))} />
        <KPICardV2 label="Scorecard latency" value={o.latencyMedianHours == null ? NA : `${Math.round(o.latencyMedianHours)}h`} subtitle={o.overBadPct == null ? 'no scorecards submitted in range' : `${pct(o.overBadPct)} later than ${report.config.latencyBadHours}h`} accent={o.overBadPct != null && o.overBadPct >= 0.2 ? 'warning' : undefined} helpText={`Median hours from interview end to scorecard, in the date range. Under ${report.config.latencyGoodHours} hours is the target; over ${report.config.latencyBadHours} is a red flag.`} onClick={() => onDrill(ledger('Scorecard latency', `Interviews with at least one submitted scorecard, ${range}. Slowest first.`, withCard, 'latency'))} />
        <KPICardV2 label="Booked next 14d" value={hrs(o.bookedNext14Hours)} subtitle={`next 28d ${hrs(o.bookedNext28Hours)} · from today`} helpText="Interviewer hours already on the calendar, counted forward from today whatever the date range." onClick={() => onDrill(ledger('Booked next 14 days', 'Interviews still on the calendar, soonest last.', bookedRows(report.ledger, 14, report.asOf), 'booked'))} />
        <KPICardV2 label="Breaks this week" value={o.overBudgetThisWeek} subtitle={`over budget · ${o.fragileReqs} fragile reqs`} accent={o.overBudgetThisWeek > 0 || o.fragileReqs > 0 ? 'warning' : undefined} helpText={`Interviewers booked over their weekly budget this week, and open reqs whose panel has fewer than ${report.config.kitActiveMinInterviews} active interviewers for a kit.`} onClick={() => onDrill({ kind: 'breaks', title: 'Breaks this week', description: 'Who is over budget this week, and which open reqs rest on too few interviewers.' })} />
      </MobileKpiGrid>

      <section className="grid gap-4 md:gap-6 lg:grid-cols-2">
        <div className="min-w-0">
          <LabelTitle className="mb-3 pb-2 border-b border-border/50">Load by function, in range</LabelTitle>
          {fnRows.length === 0 ? <EmptyStateV2 size="sm" title="No interviews in the date range" description="Widen the date range, or check that interviews are being scheduled in the ATS." /> : (
            <DataTableV2<FunctionLoad>
              columns={fnColumns}
              data={fnRows}
              keyExtractor={b => b.fn}
              onRowClick={b => onDrill(ledger(b.fn, `Interviews on ${b.fn} reqs, ${range}.`, period.filter(r => r.fn === b.fn)))}
              rowLabel={b => `${b.fn}: ${b.interviews} interviews`}
              sortColumn={fnSort.column}
              sortDirection={fnSort.direction}
              onSort={(column, direction) => setFnSort({ column, direction })}
              density="compact"
              caption="Interviews, interviewers and top-10% share by function, in the date range"
              minWidth="340px"
            />
          )}
        </div>
        <div className="min-w-0">
          <LabelTitle className="mb-3 pb-2 border-b border-border/50">How evenly interviews are shared, by week</LabelTitle>
          {trend.length === 0 ? (
            <EmptyStateV2 size="sm" title="No interviews in the last 12 weeks" description="The chart fills in once interviews are scheduled in the ATS." />
          ) : (<>
          <p className="mb-3 text-sm text-foreground">{concentrationLine}</p>
          <ul className={isMobile ? 'space-y-0.5' : 'grid grid-cols-12 gap-1'} aria-label="Concentration score by week">
            {f.giniTrend.map(t => {
              const weekEnd = new Date(t.weekStart.getTime() + 7 * 86400000);
              const label = `Week of ${formatDate(t.weekStart)} · ${t.interviews} interviews · concentration ${score(t.gini)}`;
              const openWeek = () => onDrill(ledger(`Week of ${formatDate(t.weekStart)}`, `${t.interviews} interviewer-interviews · concentration ${score(t.gini)}.`, report.ledger.filter(r => r.status === 'completed' && (r.endedAt ?? r.startedAt) >= t.weekStart && (r.endedAt ?? r.startedAt) < weekEnd)));
              const barTone = t.gini != null && t.gini >= 0.5 ? 'bg-warning/80' : 'bg-info/70';
              const barPct = `${t.gini == null ? 0 : Math.max(2, Math.round(t.gini * 100))}%`;
              return isMobile ? (
                <li key={t.weekStart.toISOString()}>
                  <button
                    type="button"
                    className="grid min-h-11 w-full grid-cols-[4.5rem_1fr_2rem] items-center gap-2 rounded-md px-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-muted/30 transition-colors"
                    title={label}
                    aria-label={label}
                    onClick={openWeek}
                  >
                    <span className="text-xs text-muted-foreground tabular-nums">{format(t.weekStart, 'MMM d')}</span>
                    {/* The same 0–100 scale, run sideways; the dashed line is 50. */}
                    <span className="relative h-3 rounded-sm bg-muted/30">
                      <span className={`absolute inset-y-0 left-0 rounded-sm ${barTone}`} style={{ width: barPct }} />
                      <span className="pointer-events-none absolute -inset-y-1 left-1/2 border-l border-dashed border-warning/60" aria-hidden="true" />
                    </span>
                    <span className="text-right text-xs text-muted-foreground tabular-nums">{score(t.gini)}</span>
                  </button>
                </li>
              ) : (
                <li key={t.weekStart.toISOString()} className="text-center">
                  <button
                    type="button"
                    className="w-full rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-muted/30 transition-colors"
                    title={label}
                    aria-label={label}
                    onClick={openWeek}
                  >
                    {/* The score on its own 0–100 scale, so a move from 30 to 34 looks like one; the dashed line is 50. */}
                    <div className="relative h-32 flex items-end justify-center">
                      <span className="pointer-events-none absolute inset-x-0 bottom-1/2 border-t border-dashed border-warning/60" aria-hidden="true" />
                      <div className={`w-full max-w-[18px] rounded-sm ${barTone}`} style={{ height: barPct }} />
                    </div>
                    <div className="text-micro text-muted-foreground tabular-nums">{score(t.gini)}</div>
                  </button>
                </li>
              );
            })}
          </ul>
          {!isMobile && f.giniTrend.length > 1 && (
            <p className="mt-1 flex justify-between text-micro text-muted-foreground tabular-nums">
              <span>{format(f.giniTrend[0].weekStart, 'MMM d')}</span>
              <span>{format(f.giniTrend[f.giniTrend.length - 1].weekStart, 'MMM d')}</span>
            </p>
          )}
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>0 = spread evenly, 100 = one person sits every panel</span>
            <span className="inline-flex items-center gap-1.5">
              {isMobile
                ? <span className="h-3 border-l border-dashed border-warning" aria-hidden="true" />
                : <span className="w-4 border-t border-dashed border-warning" aria-hidden="true" />}
              50: load rests on a few people
            </span>
          </p>
          </>)}
        </div>
      </section>
    </>
  );
}

/** This week's schedule, who is over budget, who to route to, which panels will break. */
function CoordinatorView({ report, mask, drills, onDrill }: { report: InterviewerLoadReport; mask: Mask; drills: ReturnType<typeof drillsFor>; onDrill: OpenDrill }) {
  // Default order is this week's hours, most first; every column sorts.
  const [bookedSort, setBookedSort] = useState<{ column: string; direction: SortDirection }>({ column: 'week-0', direction: 'desc' });
  const booked = useMemo(() => {
    const dir = bookedSort.direction === 'asc' ? 1 : -1;
    const rows = report.interviewers.filter(row => row.booked.next28.hours > 0);
    if (bookedSort.column === 'name') return rows.sort((a, b) => byName(mask(a.name, 'name'), mask(b.name, 'name')) * dir);
    const val = (row: InterviewerRow): number => (bookedSort.column === 'budget'
      ? row.capacity.budgetHours
      : row.booked.byWeek[Number(bookedSort.column.slice('week-'.length))]);
    return rows.sort((a, b) => (val(a) - val(b)) * dir || byName(a.name, b.name));
  }, [report.interviewers, bookedSort, mask]);
  const bookedTable = useTablePagination(booked, 25, [bookedSort, mask]);
  const bookedColumns: DataTableColumn<InterviewerRow>[] = [
    { key: 'name', header: 'Interviewer', sortable: true, render: row => <EntityLink kind="interviewer" id={row.interviewerId} from="Interviewers">{mask(row.name, 'name')}</EntityLink> },
    ...['This week', 'Next week', 'In two weeks', 'In three weeks'].map((header, index): DataTableColumn<InterviewerRow> => ({
      key: `week-${index}`, header, align: 'right', sortable: true,
      render: row => {
        const hours = row.booked.byWeek[index];
        const ratio = row.capacity.budgetHours > 0 ? hours / row.capacity.budgetHours : 0;
        const tone = hours === 0 ? 'text-muted-foreground' : ratio > 1 ? 'text-destructive' : ratio >= 0.75 ? 'text-warning' : 'text-foreground';
        return <span className={`tabular-nums ${tone}`}>{hrs(hours)}</span>;
      },
    })),
    { key: 'budget', header: 'Weekly budget', align: 'right', sortable: true, render: row => <span className="tabular-nums text-muted-foreground">{hrs(row.capacity.budgetHours)}</span> },
  ];
  const fragile = report.fragility.filter(f => f.fragile);
  return (
    <>
      <OverBudgetSection report={report} mask={mask} onPick={a => onDrill(drills.overBudget(a))} />

      <section>
        <LabelTitle className="mb-3 pb-2 border-b border-border/50">Booked hours, next four weeks</LabelTitle>
        {booked.length === 0 ? <p className="text-sm text-muted-foreground">Nothing on the calendar.</p> : (
          <DataTableV2
            columns={bookedColumns}
            data={bookedTable.pageRows}
            pagination={bookedTable.pagination}
            keyExtractor={row => row.interviewerId}
            onRowClick={row => onDrill(drills.personBooked(row, 28))}
            sortColumn={bookedSort.column}
            sortDirection={bookedSort.direction}
            onSort={(column, direction) => setBookedSort({ column, direction })}
            rowLabel={row => mask(row.name, 'name')}
            density="compact"
            caption="Booked interview hours per interviewer per week"
            minWidth="520px"
            mobileCards={{ titleKey: 'name', primaryKeys: ['week-0', 'week-1', 'budget'], disclosureLabel: 'Full four-week schedule', mobilePageSize: 8 }}
          />
        )}
      </section>

      <FragilitySection fragile={fragile} measured={report.fragility.length} unnamed={report.noInterviewerLedger?.length ?? 0} config={report.config} mask={mask} onPick={f => onDrill(drills.req(f))} />
    </>
  );
}

/** Load across my reqs, panels that will stall, scorecards to chase. */
function RecruiterView({ report, mask, drills, onDrill }: { report: InterviewerLoadReport; mask: Mask; drills: ReturnType<typeof drillsFor>; onDrill: OpenDrill }) {
  return (
    <>
      <ChaseList chase={report.chase} config={report.config} mask={mask} />
      <FragilitySection fragile={report.fragility.filter(f => f.fragile)} measured={report.fragility.length} unnamed={report.noInterviewerLedger?.length ?? 0} config={report.config} mask={mask} onPick={f => onDrill(drills.req(f))} />
    </>
  );
}

/** One person's numbers and where they sit. Each tile opens the interviews behind it. */
function SelfView({ row, report, mask, drills, onDrill, onHosted }: { row: InterviewerRow | null; report: InterviewerLoadReport; mask: Mask; drills: ReturnType<typeof drillsFor>; onDrill: OpenDrill; /** Set when some step is hosted: the Hosted tile opens this person's. */ onHosted?: (row: InterviewerRow) => void }) {
  const navigate = useNavigate();
  const nameLine = usePersonLine(row?.interviewerId);
  if (!row) return <EmptyStateV2 size="sm" title="Choose an interviewer to see their numbers." />;
  const q = row.quality;
  const c = report.config;
  const name = mask(row.name, 'name');
  const mine = forInterviewer(drills.period, row.interviewerId);
  // The scorecard tiles are measured over booked interviews only; a recorded
  // interview owes no card, so it is behind none of them.
  const mineOwed = owedRows(mine);
  const mineWithCard = mineOwed.filter(r => r.scorecards.some(c => c.interviewerId === row.interviewerId && c.submittedAt));
  const own = (title: string, description: string, rows: InterviewLedgerRow[], emphasis?: LedgerEmphasis): Drill => ({ kind: 'ledger', title: `${name} · ${title}`, description, rows, interviewerId: row.interviewerId, emphasis });
  return (
    <section className="glass-panel p-4 md:p-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-3">
        <span className="text-base font-medium text-foreground" {...nameLine}>{name}</span>
        {row.percentile != null && <span className="text-sm text-muted-foreground">sits at the {row.percentile}th percentile of interviews in range</span>}
        {row.isHiringManager && <Badge tone="neutral">Hiring manager</Badge>}
        <Button variant="ghost" size="sm" icon={CalendarDays} onClick={() => navigate(calendarInterviewerPath(row.interviewerId))}>Open their calendar</Button>
      </div>
      <MobileKpiGrid mobileVisible={4} desktopCols="sm:grid-cols-2 lg:grid-cols-4">
        <KPICardV2 label="Interviews" helpText={INTERVIEWERS_TILE_HELP.interviews} value={row.volume.period.interviews} subtitle={`in range · last 7d ${row.volume.last7.interviews}${row.volume.period.recordedByScorecard > 0 ? ` · ${row.volume.period.recordedByScorecard} recorded by scorecard only` : ''}`} onClick={() => onDrill(own('interviews', `Interviews sat in ${drills.range}.`, mine))} />
        <KPICardV2 label="Hours" helpText={INTERVIEWERS_TILE_HELP.hours} value={knownHrs(row.volume.period.hours, row.volume.period.hoursUnknown)} subtitle={`in range · ${pct(row.volume.period.share)} of the org${hoursNote(row.volume.period.hoursEstimated, row.volume.period.hoursUnknown)}`} onClick={() => onDrill(own('hours', `Interview lengths in ${drills.range}, longest first. ~ marks an estimated length.`, mine, 'hours'))} />
        <KPICardV2 label="Booked" helpText={INTERVIEWERS_TILE_HELP.booked} value={hrs(row.booked.next14.hours)} subtitle={`next 14d · ${row.booked.next14.interviews} interviews`} onClick={() => onDrill(drills.personBooked(row, 14))} />
        <KPICardV2 label="Budget used" helpText={INTERVIEWERS_TILE_HELP.budgetUsed} value={pct(row.capacity.usedPct)} subtitle={`${hrs(row.capacity.budgetHours)}/wk default${row.capacity.hours4Estimated > 0 ? ` · ${hrs(row.capacity.hours4Estimated)} of ${hrs(row.capacity.hours4)} estimated` : ''}${unknownNote(row.capacity.hours4Unknown)}`} accent={row.capacity.usedPct != null && row.capacity.usedPct > 1 ? 'warning' : undefined} onClick={() => onDrill(own('last four weeks', `Interviews in the trailing 28 days, the basis of budget use (${hrs(row.capacity.budgetHours)} a week).`, forInterviewer(trailingRows(report.ledger, 28, report.asOf), row.interviewerId), 'hours'))} />
        <KPICardV2 label="Scorecards" helpText={INTERVIEWERS_TILE_HELP.scorecards} value={pct(q.completionRate)} subtitle={`${q.submitted} of ${q.owed} owed`} onClick={() => onDrill(own('scorecards', `One scorecard owed per interview in ${drills.range}. Missing first.`, mineOwed, 'scorecards'))} />
        <KPICardV2 label="Latency" helpText={INTERVIEWERS_TILE_HELP.latency} value={q.latencyMedianHours == null ? NA : `${Math.round(q.latencyMedianHours)}h`} subtitle={`${pct(q.withinGoodPct)} within ${c.latencyGoodHours}h · ${pct(q.overBadPct)} over ${c.latencyBadHours}h`} accent={q.latencyMedianHours != null && q.latencyMedianHours > report.config.latencyBadHours ? 'warning' : undefined} onClick={() => onDrill(own('latency', 'Interviews with a submitted scorecard, slowest first.', mineWithCard, 'latency'))} />
        <KPICardV2 label="Skew vs panel" value={signedPct(q.skew)} subtitle={`pass rate ${pct(q.passRate)} · panel ${pct(q.panelPassRate)}`} helpText="Your yes rate minus the rest of the panel's on the same candidates. A persistent outlier either way is a calibration conversation, not more load." onClick={() => onDrill(own('recommendations', 'Each submitted scorecard and its recommendation.', mineWithCard, 'scorecards'))} />
        <KPICardV2 label="Calibration" value={pct(q.calibration)} subtitle={`${q.calibrationSample} with an outcome`} helpText="How often your recommendation matched the final hire / reject decision." onClick={() => onDrill(own('recommendations', 'Each submitted scorecard and its recommendation. Open the candidate in Greenhouse to see the outcome.', mineWithCard, 'scorecards'))} />
        {onHosted && (
          <KPICardV2
            label="Hosted"
            helpText={HOSTED_HELP}
            value={row.volume.period.hosted}
            subtitle={`in range · last 7d ${row.volume.last7.hosted}`} // caption-ok: a scope and a figure, as on the Interviews tile
            onClick={() => onHosted(row)}
          />
        )}
      </MobileKpiGrid>
      <p className="mt-3 text-xs text-muted-foreground">
        Active on: {row.capacity.kitsActive.length ? row.capacity.kitsActive.join(', ') : `no kit yet (fewer than ${c.kitActiveMinInterviews} of any one kit ${c.kitWindowDays === 365 ? 'this year' : `in ${c.kitWindowDays} days`})`} · declined {row.reliability.declined} of {row.reliability.invites} invites · {row.reliability.reschedules} reschedules · last interview {row.capacity.daysSinceLast == null ? NA : `${row.capacity.daysSinceLast}d ago`}
      </p>
    </section>
  );
}
