'use client';

/**
 * EvidenceDrawer — the one drawer behind every number.
 *
 * A KPI tile, a table row, a heatmap cell, a chart bar or a line in a list
 * opens this drawer over the rows it was counted from. One layout everywhere:
 * the candidate (linked to the ATS record when both ids are known), the date
 * that put the row in the count, the requisition (linked to its Greenhouse
 * job when the req came from Greenhouse), and either the stage and
 * the ATS's reason or the recruiter and hiring manager. Sections are the
 * screen's own labels; a section's row count is the number the screen showed.
 *
 * Nothing here is re-derived and nothing is inferred: rows come from the
 * same predicate that produced the count, or they are not shown.
 *
 * Open it through `useEvidence().openEvidence(...)`; screens never mount
 * their own copy.
 *
 * A connected tool's totals (Juicebox outreach) have no candidates behind
 * them. Their sections (shape 'outreach') list the tool's stored weekly rows
 * instead, one per person per week, and the measure column adds up to the
 * number on the screen. Names are masked; emails are never shown.
 *
 * Terminology: candidates withdraw and decline offers; the company rejects.
 */

import React, { createContext, useContext, useId, useMemo, useState } from 'react';
import { useInRouterContext, useLocation, useNavigate } from 'react-router-dom';
import { ArrowDownRight, Info, Search } from 'lucide-react';
import { format } from 'date-fns';

import { GlassDrawer } from '../../common/overlay/GlassDrawer';
import { useCompactPresentation } from '../../../contexts/CompactPresentationContext';
import { GreenhouseReqLink } from '../../common/GreenhouseReqLink';
import { Badge, Button, Disclosure, Input } from '../../common/controls';
import { EmptyStateTitle, LabelTitle } from '../HeadingsV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { DataTableV2, DataTableColumn, SortDirection } from '../table';
import { NA, formatDateRange } from '../format';
import { useMask } from '../../../contexts/DataMaskingContext';
import { candidateRowLabel, greenhouseJobUrl } from '../../../services/atsLinks';
import { rolePath } from '../../../routes/entityPaths';
import { getAllNavItems } from '../../navigation/navStructure';
import { InAppLink } from '../common/InAppLink';
import { CandidateLabel, CandidateNamesScope } from '../common/CandidateLabel';
import type { EvidenceAction, EvidenceMeasure, EvidenceRow, EvidenceSectionSpec, InterviewRescheduleFacts, InterviewSeatFacts, OutreachEvidenceRow } from '../../../types/evidence';
import type { OutreachMeasure } from '../../../types/outreach';
import { OUTREACH_MEASURE_LABEL, weekLabel } from '../../../services/outreachService';
import { backupsNote, daysOut, daysToExpiry, openingsNote } from '../../../services/outstandingOffersService';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { FUNNEL_STAGE_ORDER } from '../commandCenterHelpers';
import { recommendationClass, recommendationLabel } from '../interview-calendar/calendarFormat';
import { HeldPanelScorecards, ScorecardRounds, roundsScore } from './ScorecardRounds';
import { clock as zoneClock, zonedClock, zonedDay } from '../../../utils/zonedTime';
import { scrollToTopWithin } from '../common/scrollWithin';
import { PersonNameText } from '../common/personLine';
import { GLANCE_MAX_GROUPS, glanceDimensions, inGlanceGroup, type GlanceDimension } from './evidenceGlance';
import { RowsAtGlance } from './RowsAtGlance';
import { RecordingEvidenceSection } from './RecordingEvidenceSection';
import { UsageEventEvidenceSection } from './UsageEventEvidenceSection';

/** Canonical stage keys read as the tables name them ("HM Screen", not "HM SCREEN"); an ATS's own stage name passes through. */
const STAGE_LABEL = new Map<string, string>([
  ...FUNNEL_STAGE_ORDER.map(s => [s.stage as string, s.label] as [string, string]),
  ['LEAD', 'Lead'], ['REJECTED', 'Rejected'], ['WITHDREW', 'Withdrew'], ['WITHDRAWN', 'Withdrew'],
]);

export type { EvidenceAction, EvidenceRow, EvidenceSectionSpec, EvidenceShape } from '../../../types/evidence';

/**
 * The name of the page on screen, set once by the app shell. Every evidence
 * drawer's eyebrow reads it, so a drill-down always says which page it came
 * from in the page's own words.
 */
export const EvidencePageNameContext = createContext<string | null>(null);

/**
 * Whether rows link out: to the role page and to Greenhouse. Off on the
 * public landing, where those pages sit behind sign-in.
 */
const EvidenceLinksContext = createContext(true);

/**
 * Scrolls the open drawer to one of its sections, by the section's key: what
 * a summary picture (a week's bar) uses to open the rows it stands for, as
 * the section tiles do. Outside a drawer it does nothing.
 */
const EvidenceJumpContext = createContext<(sectionKey: string) => void>(() => {});
export const useEvidenceJump = () => useContext(EvidenceJumpContext);

/**
 * A row's candidate, linked only where the drawer links out: the name opens
 * the candidate's page (the drawer closes first, as for the role page) and
 * the mark beside it the ATS record.
 */
function EvidenceCandidateLabel({ candidateId, atsCandidateId, onLeave }: { candidateId: string; atsCandidateId: string | null; onLeave?: () => void }) {
  const links = useContext(EvidenceLinksContext);
  if (links && onLeave) return <LeavingCandidateLabel candidateId={candidateId} atsCandidateId={atsCandidateId} onLeave={onLeave} />;
  return <CandidateLabel candidateId={candidateId} atsCandidateId={atsCandidateId} link={links} />;
}

/** The candidate's name as a way out of the drawer, carrying where the reader came from (as RolePageLink does). */
function LeavingCandidateLabel({ candidateId, atsCandidateId, onLeave }: { candidateId: string; atsCandidateId: string | null; onLeave: () => void }) {
  const location = useLocation();
  const pageName = useContext(EvidencePageNameContext);
  const fromLabel = (location.pathname === '/' && pageName) || getAllNavItems().find(item => item.route === location.pathname)?.label;
  return <CandidateLabel candidateId={candidateId} atsCandidateId={atsCandidateId} from={fromLabel || undefined} onOpenPage={onLeave} />;
}

export interface EvidenceDrawerProps {
  open?: boolean;
  title: string;
  /** Eyebrow above the title when no page name is set (outside the app shell). */
  subtitle?: string;
  description?: React.ReactNode;
  sections: EvidenceSectionSpec[];
  /** Closing note about what the rows cannot show. */
  note?: string;
  /** Replaces the line under the section tiles (EvidenceRequest.sectionsNote). */
  sectionsNote?: string;
  /** At most two footer buttons. The drawer closes, then the action runs. */
  actions?: EvidenceAction[];
  /** Rendered above the section navigation (see EvidenceRequest.summary). */
  summary?: React.ReactNode;
  /** Rows link to the role page and Greenhouse. Default true; false where those pages are out of reach. */
  links?: boolean;
  onClose: () => void;
}

/** Maximum desktop rows rendered per evidence section. */
const EVIDENCE_PAGE_SIZE = 25;
/** Cards a phone paints per "Show more" in a candidate section; names are asked for these only. */
const EVIDENCE_MOBILE_PAGE_SIZE = 5;
/** A candidate section longer than this gets a search box above its rows (a UI threshold, not a metric). */
const EVIDENCE_SEARCH_MIN_ROWS = 100;

/** Large screens (Tailwind's xl) get the wider drawer. */
const EVIDENCE_WIDE_FROM_PX = 1280;
const EVIDENCE_WIDE_WIDTH = 'min(960px, 66vw)';

/** Footer buttons a screen may offer under the rows. */
const MAX_EVIDENCE_ACTIONS = 2;

/** Section header — one look for every block inside the overlay family. */
const SECTION_HEADER = 'mb-3 pb-2 border-b border-border/50';

/** An outcome's colour: green hired, amber the candidate's no, red the company's, plain otherwise. */
const JOURNEY_TONE: Record<NonNullable<EvidenceRow['journeyOutcome']>['kind'], string> = {
  hired: 'text-success', declined: 'text-warning', withdrew: 'text-warning', rejected: 'text-destructive',
  transferred: 'text-foreground', here: 'text-foreground', moved: 'text-foreground', closed: 'text-muted-foreground',
};

function formatMoment(date: Date | null): string {
  if (!date) return NA;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

interface DisplayRow {
  key: string;
  candidateId: string;
  atsCandidateId: string | null;
  candidateLabel: string;
  reqId: string;
  reqNumber: string | null;
  reqLabel: string;
  reqTitle: string | null;
  stage: string;
  reason: string;
  source: string;
  at: Date | null;
  recruiter: string;
  hiringManager: string;
  /** The recorded (unmasked) names behind `recruiter` and `hiringManager`, for the reporting-line mark only. */
  recruiterName: string | null;
  hiringManagerName: string | null;
  offerOutcome: EvidenceRow['offerOutcome'];
  /** What became of the application after the stage ("ever reached" rows). */
  journeyOutcome: EvidenceRow['journeyOutcome'];
  outstanding: EvidenceRow['outstanding'];
  /** `interviewers` and `scheduledBy` masked; `interviewerNames` and `scheduledByName` the recorded names, for the reporting-line mark only. */
  interview: (Omit<NonNullable<EvidenceRow['interview']>, 'interviewers'> & { interviewers: string[]; interviewerNames: (string | null)[]; scheduledByName?: string | null }) | undefined;
  measure: EvidenceRow['measure'];
  /** Earlier interviews, one line each: "Recruiter screen Sep 22 · Yes (J. Taylor)", names masked; `text` is the whole line, `name` the recorded name for the reporting-line mark. */
  earlier: Array<{ text: string; head: string; cards: Array<{ label: string; shown: string; name: string | null }> }> | undefined;
  /** Shape 'scorecard': who filed it (masked; `interviewerName` recorded) and the recommendation in words; `vote` null when none was recorded. */
  scorecard: { interviewer: string; interviewerName: string | null; recommendation: string | null; vote: string | null } | undefined;
  /** Shape 'stageScorecards': the application's interview rounds, names masked; `roundsScore` sorts them (null last). */
  rounds: EvidenceRow['interviewRounds'];
  roundsScore: number | null;
}

/** A calendar date the way the drawer prints one: "Sep 2, 2026". */
/** A reschedule row's moves in words: how many, a rebooking, the first time it was booked for, a decline before it (a fact, not a cause). */
function rescheduleLine(r: InterviewRescheduleFacts, startsAt: Date | null): string {
  if (r.moves === 0) return 'Not moved';
  const parts = [`Moved ${r.moves}×`];
  if (r.rebooked) parts.push('rebooked after a cancellation');
  if (r.originalStartedAt && (!startsAt || r.originalStartedAt.getTime() !== startsAt.getTime())) {
    parts.push(`first booked for ${r.originalStartedAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${r.originalStartedAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`);
  } else {
    parts.push('first time not recorded');
  }
  if (r.afterDecline) parts.push('after an interviewer declined');
  return parts.join(' · ');
}

const shortDate = (date: Date | null | undefined) => (date ? date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null);
/** Greenhouse's recommendation order for sorting; null when none was recorded or the value is not one it defines. */
const VOTE_ORDER = ['strong_yes', 'yes', 'no_decision', 'no', 'definitely_not'];
const voteRank = (rec: string | null): number | null => { const i = rec ? VOTE_ORDER.indexOf(rec) : -1; return i < 0 ? null : i; };

/** Interviewers' names masked as the rest of the row's names are; the votes stay. */
const maskSeats = (panel: InterviewSeatFacts[], mask: (name: string) => string): InterviewSeatFacts[] => panel.map(seat => ({ ...seat, interviewer: seat.interviewer ? mask(seat.interviewer) : null }));

interface ReqSummaryRow {
  key: string;
  reqId: string;
  reqNumber: string | null;
  reqLabel: string;
  count: number;
  measure: EvidenceRow['measure'];
  /** The section's extra figures (EvidenceSectionSpec.extraMeasures), by key. */
  extra?: Record<string, EvidenceMeasure>;
}

/** An extra figure's column key, apart from the drawer's own ('req', 'measure', 'count'). */
const extraColumnKey = (key: string) => `extra:${key}`;

/** Measures sort by value; a row with no value sorts after every valued one, both ways. */
function compareMeasure(a: EvidenceRow['measure'], b: EvidenceRow['measure'], dir: number): number {
  const av = a?.value ?? null;
  const bv = b?.value ?? null;
  if (av === null || bv === null) return av === bv ? 0 : av === null ? 1 : -1;
  return dir * (av - bv);
}

/** Said in place of a Greenhouse sync's internal key ("gh-job-9000114004") when the req has no number. */
const NO_REQ_NUMBER = 'No req number';

/** The req has no number of its own and its id is the sync's internal key, not one a person would know. */
function lacksReqNumber(row: { reqId: string; reqNumber: string | null }): boolean {
  return !(row.reqNumber ?? '').trim() && greenhouseJobUrl({ req_id: row.reqId }) !== null;
}

/** The number a req is printed by: its own, else 'No req number' for a synced key, else the id (a CSV import's own key). */
function reqNumberOf(row: { reqId: string; reqNumber: string | null }): string {
  return lacksReqNumber(row) ? NO_REQ_NUMBER : (row.reqNumber || row.reqId);
}

function reqLabelOf(row: Pick<EvidenceRow, 'reqId' | 'reqNumber' | 'reqTitle'>): string {
  const number = reqNumberOf(row);
  return row.reqTitle ? `${number} · ${row.reqTitle}` : number;
}

/**
 * The role page for a req, beside its Greenhouse link. The drawer closes
 * first, then the page opens, carrying where the reader came from.
 */
function RolePageLink({ reqId, onLeave }: { reqId: string; onLeave: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  // A phone's home at `/` names its own screen (Today, Candidates…), not Command Center.
  const pageName = useContext(EvidencePageNameContext);
  const path = rolePath(reqId);
  if (location.pathname === path) return null;
  return (
    <InAppLink
      tone="primary"
      className="-my-2 shrink-0 whitespace-nowrap text-xs"
      aria-label="Open the role page"
      onClick={(event) => {
        // The row itself may be clickable; opening the role is not that click.
        event.stopPropagation();
        const fromLabel = (location.pathname === '/' && pageName) || getAllNavItems().find(item => item.route === location.pathname)?.label;
        onLeave();
        navigate(path, { state: { from: `${location.pathname}${location.search}`, ...(fromLabel ? { fromLabel } : {}) } });
      }}
    >
      Role page
    </InAppLink>
  );
}

/**
 * A requisition cell: the Greenhouse link, and the role page inline after
 * it. A synced req with no number reads 'No req number', muted, with its id
 * in the tooltip.
 */
function ReqCellLink({ reqId, reqNumber, label, className = '', onLeave }: {
  reqId: string;
  reqNumber: string | null;
  label: string;
  className?: string;
  onLeave?: () => void;
}) {
  const blank = lacksReqNumber({ reqId, reqNumber });
  const links = useContext(EvidenceLinksContext);
  if (!links) return <span className={`inline-block min-w-0 max-w-full truncate align-bottom ${blank && label === NO_REQ_NUMBER ? 'text-muted-foreground' : ''} ${className}`} title={blank ? reqId : label}>{label}</span>;
  return (
    <span className="flex min-w-0 max-w-full items-center gap-x-2" title={blank ? reqId : undefined}>
      <GreenhouseReqLink reqId={reqId} reqNumber={reqNumber} label={label} className={`min-w-0 ${blank && label === NO_REQ_NUMBER ? 'text-muted-foreground' : ''} ${className}`} />
      {onLeave && <RolePageLink reqId={reqId} onLeave={onLeave} />}
    </span>
  );
}

function sectionCount(spec: EvidenceSectionSpec): number {
  if (spec.shape === 'outreach') return spec.outreach?.total ?? 0;
  if (spec.shape === 'recording') return spec.recordings?.length ?? 0;
  if (spec.shape === 'usageEvent') return spec.usageEvents?.length ?? 0;
  return spec.shape === 'reqSummary' && spec.requisitions ? spec.requisitions.length : spec.rows.length;
}

/** Beside the measure, the two counts a reader checks it against. */
const OUTREACH_CONTEXT: Record<OutreachMeasure, OutreachMeasure[]> = {
  contacted: ['interested', 'replied'],
  replied: ['contacted', 'interested'],
  interested: ['contacted', 'replied'],
  scheduling: ['contacted', 'replied'],
  stillRunning: ['contacted', 'replied'],
};

interface OutreachDisplayRow extends OutreachEvidenceRow {
  personShown: string;
}

const outreachCount = (row: OutreachEvidenceRow, measure: OutreachMeasure): number => (
  measure === 'contacted' ? row.contacted
    : measure === 'replied' ? row.replied
    : measure === 'interested' ? row.interested
    : row.value
);

/**
 * A connected tool's weekly rows: the week, the person, how they were put
 * into outreach, the measure (which adds up to the section's count) and two
 * counts to read it against. Replied carries the people still in sequences.
 */
function OutreachEvidenceSection({ spec, sectionId }: { spec: EvidenceSectionSpec; sectionId: string }) {
  const { mask } = useMask();
  const isMobile = useIsMobile();
  const data = spec.outreach!;
  const [sortColumn, setSortColumn] = useState('week');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [pageState, setPageState] = useState({ rows: data.rows, page: 0 });

  const displayRows = useMemo<OutreachDisplayRow[]>(
    () => data.rows.map(row => ({ ...row, personShown: row.person ? mask(row.person, 'name') : row.personLabel })),
    [data.rows, mask],
  );

  const sorted = useMemo(() => {
    const dir = sortDirection === 'asc' ? 1 : -1;
    const numeric = (row: OutreachDisplayRow): number | null => (
      sortColumn === 'value' ? row.value
        : sortColumn === 'contacted' || sortColumn === 'replied' || sortColumn === 'interested' ? outreachCount(row, sortColumn)
        : null
    );
    return [...displayRows].sort((a, b) => {
      const an = numeric(a);
      const bn = numeric(b);
      if (an !== null && bn !== null) return dir * (an - bn) || b.weekStart.localeCompare(a.weekStart);
      const text = (row: OutreachDisplayRow) => (sortColumn === 'person' ? row.personShown : sortColumn === 'enrolled' ? row.enrolledBy : row.weekStart);
      return dir * text(a).localeCompare(text(b)) || a.personShown.localeCompare(b.personShown);
    });
  }, [displayRows, sortColumn, sortDirection]);

  const page = Math.min(pageState.rows === data.rows ? pageState.page : 0, Math.max(0, Math.ceil(sorted.length / EVIDENCE_PAGE_SIZE) - 1));
  const pagination = !isMobile && sorted.length > EVIDENCE_PAGE_SIZE ? {
    page,
    pageSize: EVIDENCE_PAGE_SIZE,
    totalItems: sorted.length,
    onPageChange: (next: number) => setPageState({ rows: data.rows, page: next }),
  } : undefined;

  const stillLine = (row: OutreachDisplayRow) => (row.stillRunning > 0
    ? <p className="text-xs text-muted-foreground">{row.stillRunning.toLocaleString()} still in sequences</p>
    : null);
  const countCell = (row: OutreachDisplayRow, measure: OutreachMeasure) => (
    <div className="space-y-0.5 text-right">
      <p className=" tabular-nums">{outreachCount(row, measure).toLocaleString()}</p>
      {measure === 'replied' && stillLine(row)}
    </div>
  );

  const columns: DataTableColumn<OutreachDisplayRow>[] = [
    {
      key: 'week', header: spec.dateHeader, sortable: true, width: '16%',
      render: row => (
        <div className="space-y-0.5">
          <p className="tabular-nums">{weekLabel(row.weekStart)}</p>
          {row.weekNote && <p className="text-xs text-muted-foreground">{row.weekNote}</p>}
          {row.readNote && <p className="text-xs text-muted-foreground">{row.readNote}</p>}
        </div>
      ),
    },
    {
      key: 'person', header: 'Person', sortable: true, width: '24%',
      render: row => (
        <div className="space-y-0.5">
          <p><PersonNameText name={row.person}>{row.personShown}</PersonNameText></p>
          {row.personNote && <p className="text-xs text-muted-foreground">{row.personNote}</p>}
        </div>
      ),
    },
    { key: 'enrolled', header: 'How enrolled', sortable: true, width: '18%', render: row => row.enrolledBy },
    {
      key: 'value', header: data.measureLabel, sortable: true, width: '14%', align: 'right',
      render: row => (
        <div className="space-y-0.5 text-right">
          <p className=" tabular-nums font-semibold text-foreground">{row.value.toLocaleString()}</p>
          {data.measure === 'replied' && stillLine(row)}
        </div>
      ),
    },
    ...OUTREACH_CONTEXT[data.measure].map((measure): DataTableColumn<OutreachDisplayRow> => ({
      key: measure, header: OUTREACH_MEASURE_LABEL[measure], sortable: true, width: '14%', align: 'right',
      render: row => countCell(row, measure),
    })),
  ];

  return (
    <section id={sectionId} data-evidence-section={spec.key} aria-labelledby={`${sectionId}-title`} className="scroll-mt-4">
      <LabelTitle id={`${sectionId}-title`} className={SECTION_HEADER}>
        {spec.label} ({data.total.toLocaleString()})
      </LabelTitle>
      {data.rows.length === 0 ? (
        <div>
          <EmptyStateTitle className="text-sm mb-1">Nothing recorded</EmptyStateTitle>
          <p className="text-xs text-muted-foreground">There are no weekly rows behind this number.</p>
        </div>
      ) : (
        <>
          <p className="text-xs text-muted-foreground mb-2">
            {data.rows.length.toLocaleString()} weekly {data.rows.length === 1 ? 'row' : 'rows'} · {data.measureLabel} adds up to {data.total.toLocaleString()}
          </p>
          <div className="overflow-x-auto scroll-fade-x">
            <DataTableV2
              columns={columns.map(column => ({
                ...column,
                cellClass: 'align-top [overflow-wrap:anywhere]',
                headerClass: '!whitespace-normal [&>span]:flex-wrap',
              }))}
              data={isMobile ? sorted : sorted.slice(page * EVIDENCE_PAGE_SIZE, (page + 1) * EVIDENCE_PAGE_SIZE)}
              pagination={pagination}
              keyExtractor={row => row.id}
              sortColumn={sortColumn}
              sortDirection={sortDirection}
              onSort={(column, direction) => { setSortColumn(column); setSortDirection(direction); setPageState({ rows: data.rows, page: 0 }); }}
              density="compact"
              mobileCards={{ titleKey: 'person', subtitleKey: 'week', primaryKeys: ['value', 'enrolled'], disclosureLabel: 'More details', mobilePageSize: 5 }}
              caption={`${spec.label}: Juicebox weekly rows, one per person per week`}
            />
          </div>
        </>
      )}
    </section>
  );
}

/**
 * One series' section. Sort state is per section so each table sorts on its
 * own without disturbing its neighbours.
 */
function EvidenceSection({ spec, sectionId, onLeave, headerInTitle = false }: { spec: EvidenceSectionSpec; sectionId: string; onLeave?: () => void; headerInTitle?: boolean }) {
  const { mask } = useMask();
  const isMobile = useIsMobile();
  const [pageState, setPageState] = useState({ rows: spec.rows, page: 0 });
  // Cards painted on a phone, as the card list reports them: names are
  // resolved for these and the next page only, not every row in the section.
  const [mobileShown, setMobileShown] = useState(EVIDENCE_MOBILE_PAGE_SIZE);
  // A long candidate section can be searched in memory: candidate, req number
  // or title, source. Resolved names are a display overlay and are not
  // searched. The section's count stays the number the screen showed.
  const searchable = spec.shape !== 'reqSummary' && spec.shape !== 'outreach' && spec.rows.length > EVIDENCE_SEARCH_MIN_ROWS;
  const [query, setQuery] = useState('');
  const needle = searchable ? query.trim().toLowerCase() : '';
  // Outstanding offers open on the soonest to lapse: that is the one to chase.
  // Requisitions with a measure (days open) open on it, largest first.
  // A rule's rows with a figure (days in stage, a chance) open on it, largest first.
  // A requisition section may name its own opening order (the least worked first).
  const openingSort = spec.shape === 'reqSummary' ? spec.initialSort : undefined;
  const [sortColumn, setSortColumn] = useState<string>(openingSort
    ? (spec.extraMeasures?.some(x => x.key === openingSort.column) ? extraColumnKey(openingSort.column) : openingSort.column)
    : spec.shape === 'reqSummary' || spec.shape === 'rule' ? (spec.measureHeader ? 'measure' : spec.shape === 'rule' ? 'at' : 'count') : spec.shape === 'outstandingOffer' ? 'expires' : 'at');
  // Interviews read in calendar order.
  const [sortDirection, setSortDirection] = useState<SortDirection>(openingSort ? openingSort.direction : spec.shape === 'outstandingOffer' || spec.shape === 'interview' || spec.shape === 'upcomingInterview' ? 'asc' : 'desc');

  const displayRows = useMemo<DisplayRow[]>(() => spec.rows.map((row, index) => {
    // Sorting and mobile titles use the truthful id-derived label
    // ("Application 10000001"); a resolved name is a display overlay that the
    // CandidateLabel cell adds for accounts that may see it.
    return {
      key: `${row.candidateId}-${row.at ? row.at.getTime() : index}-${index}`,
      candidateId: row.candidateId,
      atsCandidateId: row.atsCandidateId,
      candidateLabel: candidateRowLabel(null, row.candidateId),
      reqId: row.reqId,
      reqNumber: row.reqNumber,
      reqLabel: reqLabelOf(row),
      reqTitle: row.reqTitle ?? null,
      stage: row.currentStage ? STAGE_LABEL.get(row.currentStage) ?? row.currentStage.replace(/_/g, ' ') : NA,
      reason: row.reason || NA,
      source: row.source || NA,
      at: row.at,
      recruiter: row.recruiterName ? mask(row.recruiterName) : NA,
      hiringManager: row.hiringManagerName ? mask(row.hiringManagerName) : NA,
      recruiterName: row.recruiterName,
      hiringManagerName: row.hiringManagerName,
      offerOutcome: row.offerOutcome,
      journeyOutcome: row.journeyOutcome,
      outstanding: row.outstanding,
      interview: row.interview ? {
        ...row.interview,
        interviewers: row.interview.interviewers.map(name => (name ? mask(name) : 'Unknown interviewer')),
        interviewerNames: row.interview.interviewers,
        ...(row.interview.scheduledBy !== undefined ? { scheduledBy: row.interview.scheduledBy ? mask(row.interview.scheduledBy) : 'Not recorded', scheduledByName: row.interview.scheduledBy } : {}),
      } : undefined,
      measure: row.measure,
      earlier: row.earlierInterviews?.map(item => {
        const head = `${item.name} ${format(item.startedAt, 'MMM d')}${item.recorded ? ' · recorded by scorecard, not scheduled in Greenhouse' : ''} · `;
        const cards = item.scorecards.map(card => ({
          label: card.filed ? recommendationLabel(card.recommendation) ?? 'No recommendation recorded' : 'scorecard not filed',
          shown: card.interviewer ? mask(card.interviewer) : 'Unknown interviewer',
          name: card.interviewer,
        }));
        return { head, cards, text: `${head}${cards.length ? cards.map(card => `${card.label} (${card.shown})`).join(', ') : 'No interviewer recorded'}` };
      }),
      scorecard: row.scorecard ? {
        interviewer: row.scorecard.interviewer ? mask(row.scorecard.interviewer) : 'Unknown interviewer',
        interviewerName: row.scorecard.interviewer,
        recommendation: row.scorecard.recommendation,
        vote: recommendationLabel(row.scorecard.recommendation),
      } : undefined,
      rounds: row.interviewRounds?.map(round => ({ ...round, panel: maskSeats(round.panel, mask), loops: round.loops.map(loop => ({ ...loop, panel: maskSeats(loop.panel, mask) })) })),
      roundsScore: roundsScore(row.interviewRounds),
    };
  }), [spec.rows, mask]);

  // Reason groups: what the ATS recorded, biggest first. "Not recorded" is a
  // real answer about the data, not a guess at the reason.
  const reasonGroups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of spec.rows) {
      const reason = (row.reason || '').trim() || 'Not recorded';
      counts.set(reason, (counts.get(reason) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [spec.rows]);



  // The picture above the table: the rows counted one way at a time. A phone
  // leaves out a date picture with more columns than it can list.
  // A role-count section that lists requisitions of its own counts those, not its rows: no picture.
  const glances = useMemo(() => (spec.shape === 'reqSummary' && spec.requisitions ? [] : glanceDimensions(displayRows, spec.shape))
    .filter(g => !(isMobile && g.dimension === 'when' && g.groups.length + (g.undated ? 1 : 0) > GLANCE_MAX_GROUPS)), [displayRows, spec.shape, spec.requisitions, isMobile]);
  // A phone's picture is folded; while it is open the filter line holds its place, as it does on a desktop.
  const [pictureOpen, setPictureOpen] = useState(false);
  const [glanceDimension, setGlanceDimension] = useState<GlanceDimension | null>(null);
  // A pick remembers the grouping it was made in. It applies only while that
  // grouping is showing and still has the group: when the rows change under it
  // (a cohort switch), a stale pick would filter by a group no longer on screen.
  const [glancePick, setGlancePickState] = useState<{ dimension: GlanceDimension; key: string } | null>(null);
  const glance = glances.find(g => g.dimension === glanceDimension) ?? glances[0] ?? null;
  const setGlancePick = (key: string | null) => setGlancePickState(key !== null && glance ? { dimension: glance.dimension, key } : null);
  const pick = glance && glancePick && glancePick.dimension === glance.dimension
    && glance.groups.concat(glance.undated ?? []).some(g => g.key === glancePick.key) ? glancePick.key : null;
  const restartRows = () => {
    setPageState({ rows: spec.rows, page: 0 });
    setMobileShown(EVIDENCE_MOBILE_PAGE_SIZE);
  };

  const handleSort = (column: string, direction: SortDirection) => {
    setSortColumn(column);
    setSortDirection(direction);
    setPageState({ rows: spec.rows, page: 0 });
  };

  const matchingRows = useMemo(() => {
    const picked = pick !== null && glance ? displayRows.filter(row => inGlanceGroup(row, glance, pick, spec.shape)) : displayRows;
    return needle
      ? picked.filter(row => [row.candidateLabel, row.candidateId, row.atsCandidateId, row.reqNumber, row.reqLabel, row.source]
        .some(value => value != null && value.toLowerCase().includes(needle)))
      : picked;
  }, [displayRows, needle, pick, glance, spec.shape]);
  const pickedLabel = pick !== null && glance ? glance.groups.concat(glance.undated ?? []).find(g => g.key === pick)?.label ?? null : null;
  // A role-count section counts its candidate rows by requisition: a picked bar narrows the rows it counts.
  const summaryRows = useMemo(
    () => (pick !== null && glance ? spec.rows.filter((_, index) => inGlanceGroup(displayRows[index], glance, pick, spec.shape)) : spec.rows),
    [spec.rows, displayRows, pick, glance, spec.shape],
  );
  const reqSummary = useMemo<ReqSummaryRow[]>(() => {
    const counts = new Map<string, { label: string; number: string | null; count: number }>();
    for (const row of summaryRows) {
      const existing = counts.get(row.reqId);
      if (existing) existing.count += 1;
      else counts.set(row.reqId, { label: reqLabelOf(row), number: row.reqNumber, count: 1 });
    }
    // A section may list a requisition twice (a req moved twice in a week), so the key carries its place.
    if (spec.requisitions) return spec.requisitions.map((requisition, index) => ({
      key: `${requisition.reqId}#${index}`, reqId: requisition.reqId, reqNumber: requisition.reqNumber,
      reqLabel: reqLabelOf(requisition), count: counts.get(requisition.reqId)?.count ?? 0,
      measure: requisition.measure, extra: requisition.extra,
    }));
    return [...counts.entries()].map(([reqId, v]) => ({ key: reqId, reqId, reqNumber: v.number, reqLabel: v.label, count: v.count, measure: undefined }));
  }, [summaryRows, spec.requisitions]);

  const distinctCandidates = useMemo(
    () => new Set(summaryRows.map(r => r.candidateId)).size,
    [summaryRows]
  );

  const sortedCandidateRows = useMemo(() => {
    const dir = sortDirection === 'asc' ? 1 : -1;
    return [...matchingRows].sort((a, b) => {
      switch (sortColumn) {
        case 'candidate': return dir * a.candidateLabel.localeCompare(b.candidateLabel);
        case 'req': return dir * a.reqLabel.localeCompare(b.reqLabel);
        case 'stage': return dir * a.stage.localeCompare(b.stage);
        case 'reason': return dir * a.reason.localeCompare(b.reason);
        case 'source': return dir * a.source.localeCompare(b.source);
        case 'recruiter': return dir * a.recruiter.localeCompare(b.recruiter);
        case 'hm': return dir * a.hiringManager.localeCompare(b.hiringManager);
        case 'outcome': return dir * (a.offerOutcome ?? '').localeCompare(b.offerOutcome ?? '');
        case 'journey': return dir * (a.journeyOutcome?.label ?? '').localeCompare(b.journeyOutcome?.label ?? '');
        // Dates a row may not record sort after every recorded one, both ways.
        case 'opened': case 'start': case 'expires': {
          const pick = (row: DisplayRow) => (sortColumn === 'opened' ? row.outstanding?.roleOpenedAt : sortColumn === 'start' ? row.outstanding?.proposedStart : row.outstanding?.expiresAt)?.getTime() ?? null;
          const av = pick(a); const bv = pick(b);
          if (av === null || bv === null) return av === bv ? 0 : av === null ? 1 : -1;
          return dir * (av - bv);
        }
        case 'interview': return dir * `${a.interview?.stage ?? ''} ${a.interview?.kits.join(', ') ?? ''}`.localeCompare(`${b.interview?.stage ?? ''} ${b.interview?.kits.join(', ') ?? ''}`);
        case 'panel': return dir * (a.interview?.interviewers.join(', ') ?? '').localeCompare(b.interview?.interviewers.join(', ') ?? '');
        case 'earlier': return dir * ((a.earlier?.length ?? 0) - (b.earlier?.length ?? 0));
        case 'interviewer': return dir * (a.scorecard?.interviewer ?? '').localeCompare(b.scorecard?.interviewer ?? '');
        // Recorded votes in Greenhouse's order (strong yes first); none recorded sorts last, both ways.
        case 'vote': {
          const av = voteRank(a.scorecard?.recommendation ?? null); const bv = voteRank(b.scorecard?.recommendation ?? null);
          if (av === null || bv === null) return av === bv ? 0 : av === null ? 1 : -1;
          return dir * (av - bv);
        }
        // The lead round's yes share less its no share; no round held sorts last, both ways.
        case 'scorecards': {
          const av = a.roundsScore; const bv = b.roundsScore;
          if (av === null || bv === null) return av === bv ? 0 : av === null ? 1 : -1;
          return dir * (av - bv);
        }
        case 'backups': return dir * (((a.outstanding?.finalBackups ?? 0) + (a.outstanding?.otherOffers ?? 0)) - ((b.outstanding?.finalBackups ?? 0) + (b.outstanding?.otherOffers ?? 0)));
        case 'measure': return compareMeasure(a.measure, b.measure, dir) || ((b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0));
        case 'at':
        default: return dir * ((a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
      }
    });
  }, [matchingRows, sortColumn, sortDirection]);

  const sortedReqRows = useMemo(() => {
    const dir = sortDirection === 'asc' ? 1 : -1;
    /** A requisition's figure in a column, by the column's key. */
    const figure = (row: ReqSummaryRow, column: string): EvidenceMeasure | undefined => (
      column === 'measure' ? row.measure
        : column.startsWith('extra:') ? row.extra?.[column.slice(6)]
        : row.extra?.[column]
    );
    const tie = spec.tieBreak;
    const sorted = [...reqSummary].sort((a, b) => (
      sortColumn === 'req' ? dir * a.reqLabel.localeCompare(b.reqLabel)
        : sortColumn === 'measure' || sortColumn.startsWith('extra:')
          ? compareMeasure(figure(a, sortColumn), figure(b, sortColumn), dir)
            || (tie ? compareMeasure(figure(a, tie.column), figure(b, tie.column), tie.direction === 'asc' ? 1 : -1) : 0)
            || a.reqLabel.localeCompare(b.reqLabel)
          : dir * (a.count - b.count)
    ));
    return sorted;
  }, [reqSummary, sortColumn, sortDirection, spec.tieBreak]);

  const totalRows = spec.shape === 'reqSummary' ? sortedReqRows.length : sortedCandidateRows.length;
  const visibleCandidateIds = useMemo(() => {
    const rows = isMobile ? sortedCandidateRows.slice(0, mobileShown) : sortedCandidateRows.slice(pageState.page * EVIDENCE_PAGE_SIZE, (pageState.page + 1) * EVIDENCE_PAGE_SIZE);
    return rows.map(r => r.candidateId);
  }, [sortedCandidateRows, isMobile, pageState.page, mobileShown]);
  const nextPageCandidateIds = useMemo(
    () => (isMobile
      ? sortedCandidateRows.slice(mobileShown, mobileShown + EVIDENCE_MOBILE_PAGE_SIZE).map(r => r.candidateId)
      : sortedCandidateRows.slice((pageState.page + 1) * EVIDENCE_PAGE_SIZE, (pageState.page + 2) * EVIDENCE_PAGE_SIZE).map(r => r.candidateId)),
    [sortedCandidateRows, isMobile, pageState.page, mobileShown],
  );
  const page = Math.min(pageState.rows === spec.rows ? pageState.page : 0, Math.max(0, Math.ceil(totalRows / EVIDENCE_PAGE_SIZE) - 1));
  const pagination = !isMobile && totalRows > EVIDENCE_PAGE_SIZE ? {
    page,
    pageSize: EVIDENCE_PAGE_SIZE,
    totalItems: totalRows,
    onPageChange: (nextPage: number) => setPageState({ rows: spec.rows, page: nextPage }),
  } : undefined;

  // A section whose number is a median, sum or weight over its rows shows
  // each row's figure in one more column; the others give up an eighth of
  // their width so the table still sums to 100%.
  const measureColumn: DataTableColumn<DisplayRow>[] = spec.measureHeader ? [{
    key: 'measure', header: spec.measureHeader, sortable: true, width: '12%', align: 'right',
    render: (row: DisplayRow) => <span className="tabular-nums">{row.measure?.text ?? NA}</span>,
  }] : [];
  const fitBesideMeasure = (columns: DataTableColumn<DisplayRow>[]): DataTableColumn<DisplayRow>[] => (spec.measureHeader
    ? [...columns.map(column => (column.width?.endsWith('%') ? { ...column, width: `${(parseFloat(column.width) * 0.88).toFixed(1)}%` } : column)), ...measureColumn]
    : columns);

  // "Ever reached" rows say what became of each application: the outcome, its
  // date, and for a decline, withdrawal or rejection the ATS's reason, or that
  // none was recorded.
  const withJourney = spec.rows.some(row => !!row.journeyOutcome);
  const journeyColumn = (width: string): DataTableColumn<DisplayRow> => ({
    key: 'journey', header: 'Outcome', sortable: true, width,
    render: row => {
      const outcome = row.journeyOutcome;
      if (!outcome) return NA;
      const closedBy = outcome.kind === 'declined' || outcome.kind === 'withdrew' || outcome.kind === 'rejected';
      return <div data-journey-outcome={outcome.kind} className="space-y-0.5">
        <p className={`font-medium ${JOURNEY_TONE[outcome.kind]}`}>{outcome.label}{outcome.detail ? <span className="font-normal text-muted-foreground"> {outcome.detail}</span> : null}</p>
        {outcome.at && <p className="text-xs tabular-nums text-muted-foreground">{formatMoment(outcome.at)}</p>}
        {closedBy && <p className="text-xs text-foreground">{outcome.reason ? `Reason: ${outcome.reason}` : <span className="text-muted-foreground">No reason recorded</span>}</p>}
      </div>;
    },
  });

  const candidateColumns: DataTableColumn<DisplayRow>[] = [
    {
      key: 'candidate',
      header: 'Candidate',
      sortable: true,
      width: spec.shape === 'source' ? '22%' : spec.shape === 'hire' || spec.shape === 'rule' ? '18%' : '20%',
      render: (row) => <EvidenceCandidateLabel candidateId={row.candidateId} atsCandidateId={row.atsCandidateId} onLeave={onLeave} />,
    },
    {
      key: 'at', header: spec.dateHeader, sortable: true, width: spec.shape === 'hire' || spec.shape === 'rule' ? '13%' : '17%',
      render: (row: DisplayRow) => <span className="tabular-nums whitespace-nowrap">{formatMoment(row.at)}</span>,
    },
    {
      key: 'req',
      header: 'Requisition',
      sortable: true,
      width: spec.shape === 'reason' ? '25%' : spec.shape === 'hire' ? '24%' : spec.shape === 'rule' ? '18%' : '27%',
      // The number over the title, as the activity tables show a req; a phone
      // card keeps its one-line subtitle.
      render: (row) => (isMobile
        ? <ReqCellLink reqId={row.reqId} reqNumber={row.reqNumber} label={row.reqLabel} className="text-muted-foreground" onLeave={onLeave} />
        : (
          <span className="block min-w-0">
            <ReqCellLink reqId={row.reqId} reqNumber={row.reqNumber} label={reqNumberOf(row)} className="text-muted-foreground" onLeave={onLeave} />
            {row.reqTitle && <span className="block truncate text-xs text-muted-foreground" title={row.reqTitle}>{row.reqTitle}</span>}
          </span>
        )),
    },
    ...(spec.shape === 'reason'
      ? [
          { key: 'stage', header: 'Stage', sortable: true, width: '15%', render: (row: DisplayRow) => row.stage },
          {
            key: 'reason',
            header: 'Reason',
            sortable: true,
            width: '23%',
            render: (row: DisplayRow) => <span className="break-words" title={row.reason}>{row.reason}</span>,
          },
        ]
      : spec.shape === 'source'
      ? [
          // The drawer names the stage; with outcomes, that column says what became of each application instead.
          withJourney ? journeyColumn('16%') : { key: 'stage', header: 'Stage', sortable: true, width: '16%', render: (row: DisplayRow) => row.stage },
          {
            key: 'source',
            header: 'Source',
            sortable: true,
            width: '18%',
            render: (row: DisplayRow) => <span className="block min-w-0 truncate whitespace-nowrap" title={row.source}>{row.source}</span>,
          },
        ]
      : spec.shape === 'rule'
      ? [
          // Why the row is in the count, in words: the line a reader checks the number with.
          { key: 'source', header: 'Source', sortable: true, width: '13%', render: (row: DisplayRow) => <span className="block min-w-0 truncate whitespace-nowrap" title={row.source}>{row.source}</span> },
          { key: 'reason', header: 'Why', sortable: true, width: '38%', render: (row: DisplayRow) => <span className="break-words text-xs">{row.reason}</span> },
        ]
      : spec.shape === 'hire'
      ? [
          // A hire is read by role, recruiter, hiring manager and channel: the
          // four things a reader wants to scan before opening the ATS record.
          { key: 'recruiter', header: 'Recruiter', sortable: true, width: '16%', render: (row: DisplayRow) => <PersonNameText name={row.recruiterName}>{row.recruiter}</PersonNameText> },
          { key: 'hm', header: 'Hiring manager', sortable: true, width: '14%', render: (row: DisplayRow) => <PersonNameText name={row.hiringManagerName}>{row.hiringManager}</PersonNameText> },
          { key: 'source', header: 'Source', sortable: true, width: '14%', render: (row: DisplayRow) => <span className="block min-w-0 truncate whitespace-nowrap" title={row.source}>{row.source}</span> },
        ]
      : [
          { key: 'recruiter', header: 'Recruiter', sortable: true, width: '18%', render: (row: DisplayRow) => <PersonNameText name={row.recruiterName}>{row.recruiter}</PersonNameText> },
          { key: 'hm', header: 'Hiring manager', sortable: true, width: '18%', render: (row: DisplayRow) => <PersonNameText name={row.hiringManagerName}>{row.hiringManager}</PersonNameText> },
        ]),
  ];

  const offerColumns: DataTableColumn<DisplayRow>[] = [
    { ...candidateColumns[0], width: '24%' },
    {
      key: 'outcome', header: 'Offer outcome', sortable: true, width: '22%',
      render: row => (
        <div className="space-y-2">
          {row.offerOutcome ? (
            <Badge tone={row.offerOutcome === 'accepted' ? 'success' : row.offerOutcome === 'declined' ? 'warning' : 'neutral'}>
              {row.offerOutcome === 'accepted' ? 'Accepted' : row.offerOutcome === 'declined' ? 'Declined' : row.offerOutcome === 'closed' ? 'Closed, no decision' : 'Pending'}
            </Badge>
          ) : <span>{NA}</span>}
          {row.offerOutcome === 'declined' && <p className="text-xs text-muted-foreground">Reason: {row.reason === NA ? 'Not recorded' : row.reason}</p>}
        </div>
      ),
    },
    { ...candidateColumns[1], width: '19%' },
    {
      key: 'req', header: 'Requisition & owners', sortable: true, width: '35%',
      render: row => (
        <div className="space-y-2">
          <ReqCellLink reqId={row.reqId} reqNumber={row.reqNumber} label={row.reqLabel} onLeave={onLeave} />
          <div className="space-y-1 text-xs text-muted-foreground">
            <p>Recruiter: <PersonNameText name={row.recruiterName}>{row.recruiter}</PersonNameText></p>
            <p>Hiring manager: <PersonNameText name={row.hiringManagerName}>{row.hiringManager}</PersonNameText></p>
          </div>
        </div>
      ),
    },
  ];

  const today = new Date();
  const outstandingColumns: DataTableColumn<DisplayRow>[] = [
    {
      key: 'candidate', header: 'Candidate', sortable: true, width: '22%',
      render: row => (
        <div className="space-y-1">
          <EvidenceCandidateLabel candidateId={row.candidateId} atsCandidateId={row.atsCandidateId} onLeave={onLeave} />
        </div>
      ),
    },
    {
      key: 'at', header: 'Offer out', sortable: true, width: '14%',
      render: row => {
        const days = daysOut(row.at, today);
        return (
          <div className="space-y-1">
            <p className="tabular-nums">{shortDate(row.at) ?? NA}</p>
            {days !== null && (days < 0
              // Dated ahead of today: not waiting yet, and worth a look.
              ? <p className="text-xs text-warning">dated in {-days} {days === -1 ? 'day' : 'days'}</p>
              : <p className="text-xs text-muted-foreground">{days === 0 ? 'today' : `${days} ${days === 1 ? 'day' : 'days'} waiting`}</p>)}
          </div>
        );
      },
    },
    {
      key: 'req', header: 'Role & owners', sortable: true, width: '28%',
      render: row => (
        <div className="space-y-1">
          <ReqCellLink reqId={row.reqId} reqNumber={row.reqNumber} label={row.reqLabel} onLeave={onLeave} />
          <div className="space-y-0.5 text-xs text-muted-foreground">
            <p>Opened {shortDate(row.outstanding?.roleOpenedAt) ?? 'date not recorded'}</p>
            <p>Hiring manager: <PersonNameText name={row.hiringManagerName}>{row.hiringManager}</PersonNameText></p>
            <p>Recruiter: <PersonNameText name={row.recruiterName}>{row.recruiter}</PersonNameText></p>
          </div>
        </div>
      ),
    },
    {
      key: 'expires', header: 'Start & expiry', sortable: true, width: '18%',
      render: row => {
        const facts = row.outstanding;
        const left = daysToExpiry(facts?.expiresAt ?? null, today);
        const tone = left === null ? 'text-muted-foreground' : left < 0 ? 'text-destructive' : left <= 3 ? 'text-warning' : 'text-foreground';
        return (
          <div className="space-y-1 text-xs">
            <p><span className="text-muted-foreground">Start </span>{shortDate(facts?.proposedStart) ?? <span className="text-muted-foreground">not on the offer</span>}</p>
            <p className={tone}>
              <span className="text-muted-foreground">Expires </span>
              {facts?.expiresAt
                ? <>{shortDate(facts.expiresAt)} · {left! < 0 ? `lapsed ${-left!} ${left === -1 ? 'day' : 'days'} ago` : left === 0 ? 'today' : `in ${left} ${left === 1 ? 'day' : 'days'}`}</>
                : <span className="text-muted-foreground">not recorded</span>}
            </p>
          </div>
        );
      },
    },
    {
      key: 'backups', header: 'On the role', sortable: true, width: '18%',
      render: row => row.outstanding ? (
        <div className="space-y-1 text-xs">
          <p className={row.outstanding.finalBackups + row.outstanding.otherOffers ? 'text-foreground' : 'text-muted-foreground'}>{backupsNote(row.outstanding)}</p>
          <p className="text-muted-foreground">{openingsNote(row.outstanding)}</p>
        </div>
      ) : <span>{NA}</span>,
    },
  ];

  const clock = (date: Date) => date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  // A row the calendar showed on an office's clock keeps that clock and day here, its zone named.
  const span = (start: Date, end: Date | null, zone?: string) => (end ? `${zoneClock(start, zone)}–${zonedClock(end, zone)}` : zonedClock(start, zone));
  const dayIn = (date: Date, zone: string | undefined, pattern: string) => format(zonedDay(date, zone), pattern);
  // Held interviews that carry their panel's scorecards (a week's Held cell)
  // name each interviewer with their vote, so that column takes the
  // Interviewers column's place; other interview lists keep theirs.
  const withScorecards = spec.shape === 'interview' && spec.rows.some(row => !!row.interviewRounds?.length);
  // The panel's names as one comma-separated line, each name marked for its reporting line.
  const interviewerNames = (interview: NonNullable<DisplayRow['interview']>) => interview.interviewers.map((shown, index) => (
    <React.Fragment key={index}>{index ? ', ' : ''}<PersonNameText name={interview.interviewerNames[index]}>{shown}</PersonNameText></React.Fragment>
  ));
  const interviewColumns: DataTableColumn<DisplayRow>[] = [
    { ...candidateColumns[0], width: withScorecards ? '17%' : '20%' },
    {
      key: 'at', header: spec.dateHeader, sortable: true, width: withScorecards ? '14%' : '16%',
      render: row => {
        // One interview held over several days: the span, then each day's times.
        const days = row.interview?.days ?? [];
        const zone = row.interview?.timeZone;
        if (days.length > 1) {
          return (
            <div className="space-y-1">
              <p className="tabular-nums">{formatDateRange(days[0].startedAt, days[days.length - 1].startedAt)}</p>
              {days.map(day => (
                <p key={day.startedAt.getTime()} className="text-xs text-muted-foreground tabular-nums">
                  {row.interview?.dateOnly || day.dateOnly ? `${format(day.startedAt, 'MMM d')} · time not recorded` : `${dayIn(day.startedAt, zone, 'MMM d')} · ${span(day.startedAt, day.endedAt, zone)}`}
                </p>
              ))}
            </div>
          );
        }
        const timed = !!row.at && !row.interview?.dateOnly;
        return (
          <div className="space-y-1">
            <p className="tabular-nums">{timed && zone ? dayIn(row.at!, zone, 'MMM d, yyyy') : shortDate(row.at) ?? NA}</p>
            {row.at && <p className="text-xs text-muted-foreground tabular-nums">{timed ? span(row.at, row.interview?.endsAt ?? null, zone) : 'time not recorded'}</p>}
          </div>
        );
      },
    },
    {
      key: 'interview', header: 'Interview', sortable: true, width: withScorecards ? '18%' : '20%',
      render: row => (
        <div className="space-y-1">
          <p>{row.interview?.kits.length ? row.interview.kits.join(', ') : row.interview?.stage ?? NA}</p>
          <p className="text-xs text-muted-foreground">{row.interview ? `${row.interview.stage} · ${row.interview.status}` : NA}</p>
          {row.interview?.reschedule && <p className="text-xs text-foreground">{rescheduleLine(row.interview.reschedule, row.at)}</p>}
          {row.interview?.scheduledBy !== undefined && <p className="text-xs text-muted-foreground">Scheduled by <PersonNameText name={row.interview.scheduledByName}>{row.interview.scheduledBy}</PersonNameText></p>}
        </div>
      ),
    },
    withScorecards ? {
      key: 'scorecards', header: 'Scorecards', sortable: true, width: '28%',
      render: row => <HeldPanelScorecards panel={row.rounds?.[0]?.panel} />,
    } : {
      key: 'panel', header: 'Interviewers', sortable: true, width: '18%',
      render: row => <span className="text-xs">{row.interview?.interviewers.length ? interviewerNames(row.interview) : 'None recorded'}</span>,
    },
    {
      key: 'req', header: 'Role & owners', sortable: true, width: withScorecards ? '23%' : '26%',
      render: row => (
        <div className="space-y-1">
          <ReqCellLink reqId={row.reqId} reqNumber={row.reqNumber} label={row.reqLabel} onLeave={onLeave} />
          <div className="space-y-0.5 text-xs text-muted-foreground">
            <p>Hiring manager: <PersonNameText name={row.hiringManagerName}>{row.hiringManager}</PersonNameText></p>
            <p>Recruiter: <PersonNameText name={row.recruiterName}>{row.recruiter}</PersonNameText></p>
          </div>
        </div>
      ),
    },
  ];

  // One filed scorecard per row: when it was filed, the interview it answers,
  // who filed it and the recommendation Greenhouse recorded.
  const scorecardColumns: DataTableColumn<DisplayRow>[] = [
    { ...candidateColumns[0], width: '20%' },
    {
      key: 'at', header: spec.dateHeader, sortable: true, width: '15%',
      render: row => <span className="tabular-nums">{formatMoment(row.at)}</span>,
    },
    {
      key: 'interview', header: 'Interview', sortable: true, width: '27%',
      render: row => {
        const day = row.interview?.days?.[0];
        return (
          <div className="space-y-1">
            <p>{row.interview?.kits.length ? row.interview.kits.join(', ') : row.interview?.stage ?? NA}</p>
            <p className="text-xs text-muted-foreground">{row.interview ? `${row.interview.stage} · ${row.interview.status}` : NA}</p>
            {day && <p className="text-xs text-muted-foreground tabular-nums">{shortDate(day.startedAt)} · {row.interview?.dateOnly ? 'time not recorded' : `${clock(day.startedAt)}${day.endedAt ? `–${clock(day.endedAt)}` : ''}`}</p>}
          </div>
        );
      },
    },
    {
      key: 'interviewer', header: 'Interviewer', sortable: true, width: '18%',
      render: row => <span className="text-xs">{row.scorecard ? <PersonNameText name={row.scorecard.interviewerName}>{row.scorecard.interviewer}</PersonNameText> : NA}</span>,
    },
    {
      key: 'vote', header: 'Recommendation', sortable: true, width: '20%',
      render: row => (row.scorecard?.vote
        ? <span className={`text-xs font-medium ${recommendationClass(row.scorecard.recommendation)}`}>{row.scorecard.vote}</span>
        : <span className="text-xs text-muted-foreground">{row.scorecard ? 'None recorded' : NA}</span>),
    },
  ];

  // One role's applications in one stage, a section per source: the date
  // they entered, the requisition, and how each interview round went. The
  // stage and the source are the drawer's and the section's, so no column
  // repeats them on every row.
  const stageScorecardColumns: DataTableColumn<DisplayRow>[] = withJourney ? [
    { ...candidateColumns[0], width: '19%' },
    { ...candidateColumns[1], width: '12%' },
    { ...candidateColumns[2], width: '18%' },
    { key: 'scorecards', header: 'Scorecards', sortable: true, width: '31%', render: row => <ScorecardRounds rounds={row.rounds} /> },
    journeyColumn('20%'),
  ] : [
    { ...candidateColumns[0], width: '22%' },
    { ...candidateColumns[1], width: '15%' },
    { ...candidateColumns[2], width: '23%' },
    { key: 'scorecards', header: 'Scorecards', sortable: true, width: '40%', render: row => <ScorecardRounds rounds={row.rounds} /> },
  ];

  // One role's booked interviews: who, when, which interview and panel, and
  // how the earlier interviews on the application went.
  const upcomingColumns: DataTableColumn<DisplayRow>[] = [
    {
      key: 'candidate', header: 'Candidate', sortable: true, width: '22%',
      render: row => (
        <div className="space-y-1">
          <EvidenceCandidateLabel candidateId={row.candidateId} atsCandidateId={row.atsCandidateId} onLeave={onLeave} />
          <p className="text-xs text-muted-foreground">{row.source} · now in {row.stage}</p>
        </div>
      ),
    },
    { ...interviewColumns[1], width: '16%' },
    {
      key: 'interview', header: 'Interview', sortable: true, width: '24%',
      render: row => (
        <div className="space-y-1">
          <p>{row.interview?.kits.length ? row.interview.kits.join(', ') : row.interview?.stage ?? NA}</p>
          <p className="text-xs text-muted-foreground">{row.interview ? `${row.interview.stage} · ${row.interview.status}` : NA}</p>
          <p className="text-xs text-muted-foreground">{row.interview?.interviewers.length ? interviewerNames(row.interview) : 'No interviewer recorded'}</p>
        </div>
      ),
    },
    {
      key: 'earlier', header: 'Earlier interviews', sortable: true, width: '38%',
      render: row => (row.earlier?.length
        ? <ul className="space-y-1 text-xs">{row.earlier.map(line => (
          <li key={line.text}>{line.head}{line.cards.length
            ? line.cards.map((card, index) => <React.Fragment key={index}>{index ? ', ' : ''}{card.label} (<PersonNameText name={card.name}>{card.shown}</PersonNameText>)</React.Fragment>)
            : 'No interviewer recorded'}</li>
        ))}</ul>
        : <span className="text-xs text-muted-foreground">None held on this application</span>),
    },
  ];

  // With figures beside the measure, the numbers take narrower columns whose
  // headers wrap, so the requisition keeps room in the 720px drawer.
  const extras = spec.extraMeasures ?? [];
  const besideExtras = extras.length > 0 ? { headerClass: '!whitespace-normal [&>span]:flex-wrap' } : {};
  const reqColumns: DataTableColumn<ReqSummaryRow>[] = [
    {
      key: 'req',
      header: 'Requisition',
      sortable: true,
      render: (row) => <ReqCellLink reqId={row.reqId} reqNumber={row.reqNumber} label={row.reqLabel} onLeave={onLeave} />,
    },
    ...(spec.measureHeader ? [{
      key: 'measure',
      header: spec.measureHeader,
      sortable: true,
      align: 'right' as const,
      width: extras.length > 0 ? '120px' : '130px',
      ...besideExtras,
      render: (row: ReqSummaryRow) => <span className="tabular-nums">{row.measure?.text ?? NA}</span>,
    }] : []),
    ...extras.map(x => ({
      key: extraColumnKey(x.key),
      header: x.header,
      sortable: true,
      align: 'right' as const,
      width: '104px',
      ...besideExtras,
      render: (row: ReqSummaryRow) => <span className="tabular-nums">{row.extra?.[x.key]?.text ?? NA}</span>,
    })),
    {
      key: 'count',
      header: spec.countHeader ?? spec.label,
      sortable: true,
      align: 'right',
      width: extras.length > 0 ? '112px' : spec.countHeader ? '150px' : '110px',
      ...besideExtras,
      render: (row) => <span className="tabular-nums">{row.count.toLocaleString()}</span>,
    },
  ];

  const glancePicture = glance && (() => {
    const picture = (
      <RowsAtGlance
        sectionLabel={spec.label}
        glances={glances}
        dimension={glance.dimension}
        picked={pick}
        onDimension={next => { setGlanceDimension(next); setGlancePick(null); restartRows(); }}
        onPick={key => { setGlancePick(key); restartRows(); }}
        phone={isMobile}
      />
    );
    // A phone sheet is rows first: the picture folds away until asked for.
    return isMobile
      ? <Disclosure variant="inline" size="sm" summary="Count these rows" className="mb-2" open={pictureOpen} onOpenChange={setPictureOpen}>{picture}</Disclosure>
      : picture;
  })();
  // While the picture is showing the line holds its place (the Show all button's height: 36px on a desktop, 44px on a phone), empty until a bar is picked, so picking a bar or switching what the bars count never moves the rows.
  const holdLine = !!glance && (!isMobile || pictureOpen);
  const filtered = !!needle || pickedLabel !== null;
  const shownCount = spec.shape === 'reqSummary' ? summaryRows.length : matchingRows.length;
  const filterLine = (filtered || holdLine) && (
    <div className={`mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground ${holdLine ? 'min-h-11 md:min-h-9' : ''}`} aria-live="polite">
      {filtered && (
        <span>Showing {shownCount.toLocaleString()} of {displayRows.length.toLocaleString()}{pickedLabel !== null ? ` · ${pickedLabel}` : ''}</span>
      )}{/* caption-ok: the filter's state */}
      {pickedLabel !== null && (
        <Button variant="ghost" size="sm" onClick={() => { setGlancePick(null); restartRows(); }}>Show all</Button>
      )}
    </div>
  );

  return (
    <section id={sectionId} data-evidence-section={spec.key} aria-labelledby={`${sectionId}-title`} className="scroll-mt-4">
      {/* On a phone a lone section's name and count are the drawer title, so its header is for screen readers only. */}
      <LabelTitle id={`${sectionId}-title`} className={headerInTitle ? 'sr-only' : SECTION_HEADER}>
        {spec.label} ({sectionCount(spec).toLocaleString()})
      </LabelTitle>

      {sectionCount(spec) === 0 ? (
        <div>
          <EmptyStateTitle className="text-sm mb-1">Nothing recorded</EmptyStateTitle>
          <p className="text-xs text-muted-foreground">
            There are no records behind this number.
          </p>
        </div>
      ) : spec.shape === 'reqSummary' ? (
        <>
          {glancePicture}
          {filterLine}
          <p className="text-xs text-muted-foreground mb-2">
            {spec.requisitions
              ? `${reqSummary.length.toLocaleString()} ${reqSummary.length === 1 ? 'requisition' : 'requisitions'} · ${spec.rows.length.toLocaleString()} candidate records, not hires`
              : `${distinctCandidates.toLocaleString()} candidates across ${reqSummary.length.toLocaleString()} reqs`}
          </p>
          {/* From md the drawer body is the only scroller, so the header sticks to it. */}
          <div className="overflow-x-auto md:overflow-visible scroll-fade-x">
            <DataTableV2
              columns={reqColumns}
              stickyHeader
              stickyHeaderTop="-top-5 md:-top-6"
              data={isMobile ? sortedReqRows : sortedReqRows.slice(page * EVIDENCE_PAGE_SIZE, (page + 1) * EVIDENCE_PAGE_SIZE)}
              pagination={pagination}
              keyExtractor={(row) => row.key}
              sortColumn={sortColumn}
              sortDirection={sortDirection}
              onSort={handleSort}
              density="compact"
              mobileCards={{ titleKey: 'req', primaryKeys: [...(spec.measureHeader ? ['measure'] : []), ...(spec.extraMeasures ?? []).map(x => extraColumnKey(x.key)), 'count'], mobilePageSize: 5 }}
              caption={`${spec.label}, counted by requisition`}
            />
          </div>
        </>
      ) : (
        <>
          {glancePicture}
          {spec.shape === 'reason' && (!glance || isMobile) && (
            <p className="text-xs text-muted-foreground mb-2">
              {reasonGroups.length > 6 ? 'Most common reasons: ' : ''}
              {reasonGroups.slice(0, 6).map(([reason, count]) => `${reason} ${count}`).join(' · ')}
              {reasonGroups.length > 6 ? ` · ${reasonGroups.length - 6} other reasons in the records below` : ''}
            </p>
          )}
          {searchable && (
            <div className="mb-2 space-y-1">
              <Input
                leadingIcon={Search}
                value={query}
                onChange={event => {
                  setQuery(event.target.value);
                  restartRows();
                }}
                placeholder="Candidate, req number or title, or source"
                aria-label="Search these rows"
                wrapperClassName="md:w-80"
              />
            </div>
          )}
          {filterLine}
          {/* From md the drawer body is the only scroller, so the header sticks to it. */}
          <div className="overflow-x-auto md:overflow-visible scroll-fade-x">
            <CandidateNamesScope candidateIds={visibleCandidateIds} prefetchIds={nextPageCandidateIds}>
            <DataTableV2
              stickyHeader
              stickyHeaderTop="-top-5 md:-top-6"
              columns={(spec.shape === 'offer' ? offerColumns : spec.shape === 'outstandingOffer' ? outstandingColumns : spec.shape === 'interview' ? interviewColumns : spec.shape === 'upcomingInterview' ? upcomingColumns : spec.shape === 'scorecard' ? scorecardColumns : spec.shape === 'stageScorecards' ? stageScorecardColumns : fitBesideMeasure(candidateColumns)).map(column => ({
                ...column,
                cellClass: 'align-top [overflow-wrap:anywhere]',
                headerClass: '!whitespace-normal [&>span]:flex-wrap',
              }))}
              data={isMobile ? sortedCandidateRows : sortedCandidateRows.slice(page * EVIDENCE_PAGE_SIZE, (page + 1) * EVIDENCE_PAGE_SIZE)}
              pagination={pagination}
              keyExtractor={(row) => row.key}
              sortColumn={sortColumn}
              sortDirection={sortDirection}
              onSort={handleSort}
              density="compact"
              emptyState={needle ? <EmptyStateV2 size="sm" className="py-0" title="Nothing matches" description="No rows in this section match the search." /> : undefined}
              mobileCards={{
                titleKey: 'candidate', subtitleKey: 'req',
                primaryKeys: spec.shape === 'outstandingOffer' ? ['at', 'expires', 'backups'] : spec.shape === 'interview' ? ['at', 'interview', withScorecards ? 'scorecards' : 'panel'] : spec.shape === 'upcomingInterview' ? ['at', 'interview', 'earlier'] : spec.shape === 'scorecard' ? ['at', 'interviewer', 'vote', 'interview'] : spec.shape === 'stageScorecards' ? [...(withJourney ? ['journey'] : []), 'scorecards', 'at'] : spec.shape === 'offer' ? ['outcome', 'at']
                  : [
                    ...(spec.measureHeader ? ['measure'] : []),
                    ...(spec.shape === 'reason' ? ['at', 'reason'] : spec.shape === 'source' ? [...(withJourney ? ['journey'] : []), 'at', 'source'] : spec.shape === 'rule' ? ['reason', 'at', 'source'] : spec.shape === 'hire' ? ['at', 'recruiter', 'source'] : ['at', 'recruiter']),
                  ],
                // How the interviews went needs the card's full width to read on one line a round.
                ...(spec.shape === 'stageScorecards' || withScorecards ? { wideKeys: ['scorecards'] } : {}),
                disclosureLabel: 'More details', mobilePageSize: EVIDENCE_MOBILE_PAGE_SIZE,
                onVisibleCountChange: setMobileShown,
              }}
              caption={`Every candidate counted in ${spec.label}`}
            />
            </CandidateNamesScope>
          </div>
        </>
      )}
    </section>
  );
}

export function EvidenceDrawer({ open, title, subtitle = 'Evidence', description, sections, note, sectionsNote, actions, summary, onClose, links = true }: EvidenceDrawerProps) {
  const evidenceId = useId();
  const pageName = useContext(EvidencePageNameContext);
  const compact = useCompactPresentation();
  // From 1280 up the rows get room: a requisition reads in full instead of truncating.
  const wide = !useIsMobile(EVIDENCE_WIDE_FROM_PX);
  // The role page link needs the router; a drawer rendered outside one (a
  // test, a share page) simply leaves it out.
  const inRouter = useInRouterContext();
  const total = sections.reduce((count, section) => count + sectionCount(section), 0);
  const countsRequisitions = sections.length > 0 && sections.every(section => section.shape === 'reqSummary' && section.requisitions);
  // Two at most: a drawer footer that reads as a menu is a screen of its own.
  const footerActions = (actions ?? []).slice(0, MAX_EVIDENCE_ACTIONS);
  // A phone sheet is short: the rows come first (phone-13). What the number
  // counts folds behind a closed disclosure, and a lone section whose name is
  // the title adds its count to the title instead of a header of its own.
  const isMobile = useIsMobile();
  const lone = sections.length === 1 && !summary ? sections[0] : null;
  const countInTitle = isMobile && !!lone && lone.label === title;
  const describes = description ?? 'The people and requisitions behind this number.';
  // Scroll inside the drawer without a #fragment history entry, as the section tiles do.
  // Only the drawer's own body moves: scrollIntoView would also scroll a phone sheet's fixed shell.
  const jumpTo = (sectionKey: string) => { const target = document.getElementById(`${evidenceId}-${sectionKey}`); if (target) scrollToTopWithin(target); };
  return (
    <EvidenceLinksContext.Provider value={links}>
    <EvidenceJumpContext.Provider value={jumpTo}>
    <GlassDrawer
      open={open}
      title={countInTitle && lone ? `${title} · ${sectionCount(lone).toLocaleString()}` : title}
      subtitle={pageName ?? subtitle}
      description={isMobile ? undefined : describes}
      onClose={onClose}
      size="lg"
      width={wide ? EVIDENCE_WIDE_WIDTH : undefined}
      footer={footerActions.length > 0 ? (
        <>
          {footerActions.map((action, index) => (
            <Button
              key={action.label}
              variant={index === 0 ? 'secondary' : 'ghost'}
              fullWidthOnMobile
              onClick={() => {
                // Close first: the action may open the req, another drawer or
                // a different screen, and two overlays must never stack here.
                onClose();
                action.onSelect();
              }}
            >
              {action.label}
            </Button>
          ))}
        </>
      ) : undefined}
    >
      {isMobile && (
        <Disclosure variant="inline" size="sm" summary="What this counts">
          <div className="pb-1 text-sm text-muted-foreground">{describes}</div>
        </Disclosure>
      )}
      {summary && (
        <div data-evidence-summary="" className="rounded-lg border border-border/60 bg-muted/20 p-4">{summary}</div>
      )}
      {/* The summary is the navigation when there is one: its bars jump to the sections, so the count tiles would only repeat it. */}
      {sections.length > 1 && !summary && (
        <nav aria-label="Sections" className="grid grid-cols-2 gap-3">
          {sections.map(spec => (
            <a key={spec.key} href={`#${evidenceId}-${spec.key}`}
              // Scroll inside the drawer without a #fragment history entry:
              // Back must close the drawer, not walk back through its jumps.
              onClick={event => {
                const target = document.getElementById(`${evidenceId}-${spec.key}`);
                if (!target) return;
                event.preventDefault();
                scrollToTopWithin(target);
              }}
              aria-label={`Jump to ${spec.label}: ${sectionCount(spec)} recorded`}
              className="group rounded-lg border border-border/60 bg-muted/20 p-4 transition-colors hover:bg-muted/50 outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
              <span className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
                {spec.label}<ArrowDownRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </span>
              <span className="mt-2 block text-2xl font-semibold tabular-nums text-foreground">{sectionCount(spec).toLocaleString()}</span>
            </a>
          ))}
        </nav>
      )}
      {sections.length > 1 && !compact && (
        <div className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>{sectionsNote ?? (countsRequisitions
            ? 'The totals count requisitions. Candidate records in the tables are supporting context, not hires or positions filled.'
            : 'Totals match the numbers on the screen. A person can appear in more than one section.')}</p>
        </div>
      )}
      {/* A drawer whose rows are people other than candidates (hiring
          managers) carries them in its summary and may have no sections. */}
      {sections.length === 0 && !summary ? (
        <div>
          <EmptyStateTitle className="text-sm mb-1">Nothing to show</EmptyStateTitle>
          <p className="text-xs text-muted-foreground">There are no records behind this number.</p>
        </div>
      ) : (
        sections.map(spec => (spec.shape === 'outreach'
          ? <OutreachEvidenceSection key={spec.key} spec={spec} sectionId={`${evidenceId}-${spec.key}`} />
          : spec.shape === 'usageEvent'
          ? <UsageEventEvidenceSection key={spec.key} spec={spec} sectionId={`${evidenceId}-${spec.key}`} headerInTitle={countInTitle} />
          : spec.shape === 'recording'
          ? <RecordingEvidenceSection key={spec.key} spec={spec} sectionId={`${evidenceId}-${spec.key}`} headerInTitle={countInTitle}
              renderCandidate={candidateId => <EvidenceCandidateLabel candidateId={candidateId} atsCandidateId={null} onLeave={inRouter && links ? onClose : undefined} />} />
          : <EvidenceSection key={spec.key} spec={spec} sectionId={`${evidenceId}-${spec.key}`} onLeave={inRouter && links ? onClose : undefined} headerInTitle={countInTitle} />))
      )}
      {(note || (total === 0 && !summary)) && (
        <div className="flex items-start gap-2 rounded-xl border border-border/50 p-3 text-xs leading-relaxed text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>{note ?? 'Only records the ATS holds are listed; nothing is estimated in.'}</p>
        </div>
      )}
    </GlassDrawer>
    </EvidenceJumpContext.Provider>
    </EvidenceLinksContext.Provider>
  );
}

export default EvidenceDrawer;
