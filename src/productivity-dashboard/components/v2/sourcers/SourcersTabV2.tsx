/**
 * SourcersTabV2 — where each sourcer's time went and whether it paid off,
 * from the one footprint Greenhouse keeps of them: the applications they are
 * credited for. Org view: totals, the sourcer table, open reqs nobody is
 * sourcing for. Sourcer view: the week-by-req grid of candidates added, the
 * funnel of what they added beside inbound applicants on the same reqs, and
 * the reqs they were on. Every tile, cell and line opens its rows.
 *
 * With Juicebox connected, an Outreach view shows the team's outreach by
 * week and person beside what Greenhouse credits each person, and the
 * Sourcer view gets that person's outreach under their name. Applications
 * whose channel is Sourced but that name no sourcer are their own group,
 * 'Sourced, no sourcer credit', beside sourced and inbound.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SOURCERS_TILE_HELP } from '../kpiTileHelp';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Users } from 'lucide-react';
import { SubViewHeader } from '../SubViewHeader';
import { KPICardV2 } from '../KPICardV2';
import { MobileKpiGrid } from '../MobileKpiGrid';
import { EmptyStateV2 } from '../EmptyStateV2';
import { LabelTitle } from '../HeadingsV2';
import { Button, Notice, Select, Badge, ViewSwitch } from '../../common/controls';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import type { HelpContent } from '../../common/HelpDrawer';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { NA, formatDate, formatDateRange } from '../format';
import { useAuth } from '../../../../contexts/AuthContext';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useTablePagination } from '../../../hooks/useTablePagination';
import { useSourcerReport } from '../../../hooks/useSourcerReport';
import { isInboundApplication, isReferralApplication, isSourcedCredit, isUncreditedSourced } from '../../../services/enrichment/sourcedCredit';
import { useSoWhatRegister } from '../../../hooks/useSoWhat';
import { useOutreach, useOutreachReload } from '../../../hooks/useOutreach';
import { buildSourcerFactPack } from '../../../services/reportFactPacks';
import { OUTREACH_LABELS } from '../../../services/outreachService';
import { reachedScreen, type SourcerReport, type SourcerRow, type SourcerFunnel, type SourcedCandidateRow, type SourcedApplicationRow, type CoverageRow, INBOUND_DEFINITION, REFERRAL_RULE, SOURCED_RULE } from '../../../services/sourcerReportService';
import type { OutreachSummary } from '../../../types/outreach';
import { SourcerDrillDrawer, type SourcerDrill } from './SourcerDrillDrawer';
import { useEvidence } from '../evidence';
import { evidenceLookup, evidenceRowOf, evidenceSection, outreachEvidence } from '../../../services/evidenceRows';
import { JUICEBOX_SETTINGS_PATH } from '../outreach/OutreachStatusNotice';
import { AGENT_CREDIT_NOTE, OutreachView, SourcerOutreachBand } from './OutreachView';
import { OUTREACH_WEEKS_HELP } from '../../../help/pageHelp/shared';
import { OUTREACH_BY_COMPANY_HELP } from './OutreachByCompany';
import { sourcerPicks, usePersonOutreach, type SourcerPick } from './outreachPeople';
import { NoSourcedCreditState, REACHED_SCREEN_LABEL, UNCREDITED_LABEL, UncreditedSourcedNotice, uncreditedSourcedEvidence } from './UncreditedSourcedNotice';
import { RiseIn } from '../RiseIn';
import { relatedPages } from '../pageMeta';
import { calendarDays } from '../../../../shared/calendarDays';
import { EntityLink } from '../common/EntityLink';
import { PersonNameText, personLineProps, useReportingLinesOn } from '../common/personLine';

type View = 'org' | 'outreach' | 'sourcer';
const VIEW_LABEL: Record<View, string> = { org: 'Org', outreach: 'Outreach', sourcer: 'Sourcer' };
const isView = (value: string | null): value is View => value === 'org' || value === 'outreach' || value === 'sourcer';
type Mask = (v: string, k: 'name') => string;
type OpenDrill = (d: SourcerDrill) => void;
/** Open 'Sourced, no sourcer credit' rows in the shared evidence drawer. */
type OpenUncredited = (rows: SourcedCandidateRow[], title: string, description: string, words?: { subtitle?: string; sectionLabel?: string }) => void;

const pct = (n: number | null | undefined) => (n == null ? NA : `${Math.round(n * 100)}%`);
const rate = (part: number, whole: number) => (whole > 0 ? part / whole : null);
const days = (n: number | null) => (n == null ? NA : `${Math.round(n)}d`);
const weekLabel = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
/** Names and titles in reading order: "Role 2" before "Role 10". */
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** What Show your work says about Juicebox outreach, when it is on the page. */
const OUTREACH_CAVEATS = [
  'Juicebox weeks run Monday to Sunday in UTC, while Greenhouse adds use your local week, so the edges of a week can differ by a few hours.',
  'Juicebox outreach and Greenhouse applications are not linked person by person, so there is no conversion rate between them.',
  'Juicebox returns at most 100 rows per read; a week that passed that limit is marked and may be incomplete.',
];

export function SourcersTabV2() {
  const { state, bookedKits } = useDashboard();
  const { mask } = useMask();
  const { userRole } = useAuth();
  const { openEvidence } = useEvidence();
  const isAdmin = userRole === 'admin' || userRole === 'super_admin';
  const [searchParams, setSearchParams] = useSearchParams();
  const viewParam = searchParams.get('view');
  const [view, setView] = useState<View>(() => (isView(viewParam) ? viewParam : 'org'));
  const [sourcerId, setSourcerId] = useState('');
  const [drill, setDrill] = useState<SourcerDrill | null>(null);
  const phone = useIsMobile();

  // A link can name the view (?view=outreach, from Settings, Command Center
  // and Ask). Applied once per distinct value, so it never fights the
  // reader's own choice afterwards.
  const appliedViewParam = useRef(viewParam);
  useEffect(() => {
    if (viewParam === appliedViewParam.current) return;
    appliedViewParam.current = viewParam;
    if (isView(viewParam)) setView(viewParam);
  }, [viewParam]);

  const { requisitions, candidates, events, users, config } = state.dataStore;
  const { report, measuring, error, retry } = useSourcerReport({ requisitions, candidates, events, users, stageMapping: config.stageMapping, filters: state.filters, greenhouseAppHost: config.greenhouseAppHost ?? null, countScorecardOnlyInterviews: config.countScorecardOnlyInterviews ?? true, timezone: config.timezone, interviewSteps: config.interviewSteps, bookedKits }, state.datasetEpoch);

  // Juicebox outreach over the master date range, following the Recruiters filter.
  const outreach = useOutreach({ kind: 'range', dateRange: state.filters.dateRange });
  const reloadOutreach = useOutreachReload();
  const outreachKind = outreach.status.kind;
  const outreachOn = outreachKind !== 'not_connected' && outreachKind !== 'unavailable';
  const shownView: View = view === 'outreach' && !outreachOn ? 'org' : view;
  // While the first read is out, the Outreach segment waits rather than appear
  // and vanish for an org with nothing connected, unless a link asked for it.
  const viewOptions = (outreachOn && (outreachKind !== 'loading' || shownView === 'outreach')
    ? (['org', 'outreach', 'sourcer'] as View[])
    : (['org', 'sourcer'] as View[])).map(value => ({ value, label: VIEW_LABEL[value] }));

  // The Sourcer picker: everyone credited in Greenhouse, and everyone with Juicebox outreach in the range.
  const picks = useMemo(() => sourcerPicks(report, outreach.people), [report, outreach.people]);
  const pick = picks.find(p => p.id === sourcerId) ?? null;
  const selected = pick?.sourcer ?? null;
  // The pick is the scope: their own outreach, whatever the Recruiters filter says.
  const personOutreach = usePersonOutreach(shownView === 'sourcer' ? pick?.id ?? null : null, outreach);

  // "So what?" copilot — the numbers on this screen, in its own words.
  const packOutreach = !outreachOn || outreachKind === 'loading' ? null
    : shownView === 'outreach' ? outreach
    : shownView === 'sourcer' ? personOutreach
    : null;
  const soWhatFactPack = useMemo(
    () => (report ? buildSourcerFactPack(report, shownView, selected, mask, state.filters, packOutreach) : null),
    [report, shownView, selected, mask, state.filters, packOutreach],
  );
  useSoWhatRegister(soWhatFactPack);
  const range = report ? formatDateRange(report.period.start, report.period.end) : 'the selected date range';

  // The switch writes the view to the address (replace), so a reload or a
  // shared link opens the same view; ?view= is read on entry above.
  const changeView = (next: View) => {
    setView(next);
    setSearchParams(prev => {
      const params = new URLSearchParams(prev);
      params.set('view', next);
      return params;
    }, { replace: true });
  };
  const openSourcer = (s: SourcerRow) => { setSourcerId(s.sourcerId); setView('sourcer'); };
  const openSourcerById = (id: string) => { setSourcerId(id); setView('sourcer'); };

  const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  const openUncredited: OpenUncredited = (rows, title, description, words) => {
    // Only the candidates behind the rows, found on the click, never an index of the whole store at mount.
    const ids = new Set(rows.map(r => r.candidateId));
    const byId = new Map(candidates.filter(c => ids.has(c.candidate_id)).map(c => [c.candidate_id, c]));
    openEvidence(uncreditedSourcedEvidence(rows, byId, lookup, { title, description, ...words }));
  };

  // The person picker: in the view row on a wide screen, the Sourcer view's
  // title on a phone (so the name is not printed twice).
  const sourcerPicker = (
    <div className="min-w-0 md:w-72">
      <span id="sourcer-picker-label" className="sr-only">Sourcer</span>
      <Select
        id="sourcer-picker"
        labelledBy="sourcer-picker-label"
        allowEmpty
        placeholder="Choose a sourcer…"
        value={sourcerId}
        onChange={setSourcerId}
        options={[...picks]
          .sort((a, b) => byName(a.name, b.name))
          .map(p => ({ value: p.id, label: mask(p.name, 'name') }))}
      />
    </div>
  );

  return (
    <RiseIn className="space-y-4 md:space-y-6" deps={[shownView]}>
      <SubViewHeader
        title="Sourcers"
        related={relatedPages('diagnose:sourcers')}
        navId="diagnose:sourcers"
        // The period is the master range, which its filter chip names; the
        // header says it only when it is not: the report stops at today when
        // the range runs past it. Compared by calendar day: a range ending
        // today ends at midnight, the report now.
        notice={report && calendarDays(state.filters.dateRange.endDate, report.period.end) > 0
          ? <p className="text-xs text-muted-foreground">Period ends today, {formatDate(report.period.end)}</p>
          : null}
        helpContent={sourcerHelp(report, outreachOn, config.countScorecardOnlyInterviews ?? true)}
      />

      {/* The view is a row under the title, not a card of its own; the
          person picker joins it when a view is about one person. On a phone
          the switch fills the row and the picker is the Sourcer view's title. */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <ViewSwitch ariaLabel="Sourcer view" label="View" options={viewOptions} value={shownView} onChange={changeView} />
        {shownView === 'sourcer' && report && !phone && sourcerPicker}
      </div>

      {shownView === 'outreach' ? (
        <OutreachView summary={outreach} report={report} isAdmin={isAdmin} onOpenSourcer={openSourcerById} onRetry={reloadOutreach} />
      ) : !report ? (
        <div className="glass-panel p-6 text-sm text-muted-foreground" aria-busy={measuring}>
          {measuring ? <span role="status">Measuring sourcing…</span> : error ? (
            <div role="alert" className="space-y-3">
              <p>{error}</p>
              <Button variant="secondary" onClick={retry}>Try again</Button>
            </div>
          ) : 'No sourced applications in the loaded data.'}
        </div>
      ) : (
        <>
          {shownView === 'org' && <OrgView report={report} mask={mask} range={range} onDrill={setDrill} onPick={openSourcer} outreach={outreach} isAdmin={isAdmin} onOpenUncredited={openUncredited} />}
          {shownView === 'sourcer' && <SourcerView report={report} pick={pick} mask={mask} range={range} onDrill={setDrill} outreach={outreach} personOutreach={personOutreach} isAdmin={isAdmin} onOpenUncredited={openUncredited} picker={phone ? sourcerPicker : undefined} />}
        </>
      )}

      {report && <SourcerDrillDrawer drill={drill} mask={mask} onClose={() => setDrill(null)} />}
    </RiseIn>
  );
}

/**
 * The method, in the header's help drawer: what each number is, where it
 * comes from, and what Greenhouse does not record. The report pages keep
 * their method in one place; this was a "Show your work" drawer.
 */
function sourcerHelp(report: SourcerReport | null, outreachOn: boolean, scorecardOnlyCounts: boolean): HelpContent {
  return {
    whatYouSee: `Where each sourcer's time went and whether it paid off, from the one footprint Greenhouse keeps of sourcing: the applications credited to a sourcer on a sourcing channel. The Org view has the totals, the sourcers and the open reqs that got no sourced add; the Sourcer view has one person's weeks, reqs and funnel. ${outreachOn ? 'Master filters apply to Greenhouse numbers; Juicebox outreach has no role, so role filters do not narrow it.' : 'All master filters apply.'}`,
    howItWorks: (
      <div className="space-y-4">
        <div>
          <Def k="Added" v="An application credited to the sourcer whose channel is a sourcing one (Greenhouse source type Prospecting, a source named for sourcing, or a prospect with no other channel named), on the day it was created in Greenhouse. A credit on a job-board, career-site, agency or internal application is the person who loaded or moved it, not sourcing; those count as inbound. This is the only footprint of sourcing work the ATS keeps." />
          <Def k="Prospect" v="Found and attached to the job before applying: the sourcer's own pipeline. The rest applied on a sourcing channel and were credited to the sourcer." />
          <Def k="Funnel" v="Of the people added in the range, how many reached screen, HM screen, onsite, offer and hire by today (furthest stage; a hire counts at every stage). Percentages are of added. An interview booked for a later date is not a screen yet." />
          <Def k="Hired in range" v="Sourced applications (credited to the sourcer, on a sourcing channel) hired in the range, whenever they were added: its own group of people, not the adds. A hire credited to someone on a job-board or other non-sourcing channel is not a sourced hire. A sourcer with a hire and no add in the range is listed with 0 added." />
          <Def k="Inbound" v={`${INBOUND_DEFINITION} The comparison that says whether sourcing beats the inbound flow.`} />
          <Def k="Referrals" v={REFERRAL_RULE} />
          <Def k={UNCREDITED_LABEL} v="Applications on a sourcing channel that name no one in Greenhouse, added in the range. Their own group: counted as neither sourced nor inbound, and credited to no one. Sourced, this group, referrals and inbound add up to every application added." />
          <Def k="To screen" v="Days from the add to the recruiter's first screen. Slow here is on the recruiter, not the sourcer." />
          <Def k="Screens sat" v={scorecardOnlyCounts
            ? 'Screens and interviews held in the range with the sourcer on the panel, each counted once for them. Held means marked complete in Greenhouse, or a scorecard was filed, even when the interview was never scheduled in Greenhouse. A scorecard for a review step (a kit no one ever booked, like Application Review) does not count.'
            : 'Screens and interviews held in the range with the sourcer on the panel, each counted once for them. Held means marked complete in Greenhouse, or a scorecard was filed for the booking. Interviews never scheduled in Greenhouse are left out (Settings).'} />
          <Def k="Uncovered" v={SOURCERS_TILE_HELP.uncovered} />
        </div>
        {outreachOn && (
          <div>
            <LabelTitle className="mb-2">Outreach (Juicebox)</LabelTitle>
            <Def k={OUTREACH_LABELS.contacted} v="People a Juicebox sequence started for in the week, Monday to Sunday in UTC. Final once the week ends, so it is the one count compared with the weeks before." />
            <Def k={`${OUTREACH_LABELS.contacted} by week`} v={OUTREACH_WEEKS_HELP} />
            <Def k={OUTREACH_LABELS.replied} v="Replies so far from the people put into outreach in those weeks. People still in sequences stay in the base, so recent weeks keep rising; it is never read as a drop." />
            <Def k={`${OUTREACH_LABELS.interested} and ${OUTREACH_LABELS.scheduling}`} v="Replies Juicebox tagged positive, and replies in scheduling, so far. Shown apart." />
            <Def k={OUTREACH_LABELS.agentAuto} v="People a Juicebox sourcing agent put into outreach with no person approving. They count for the owner of the agent's project." />
            <Def k="Agent leads" v={AGENT_CREDIT_NOTE} />
            <Def k={OUTREACH_LABELS.stillRunning} v="People whose sequence is still running: their replies are not in yet." />
            <Def k="Matched by email" v="A Juicebox user is a PlatoVue person when their email matches, compared lower-case. There is no matching by name; everyone else shows as not matched, or as no owner recorded." />
            <Def k="Outreach by company" v={OUTREACH_BY_COMPANY_HELP} />
          </div>
        )}
      </div>
    ),
    whatToLookFor: [
      'Yield against inbound on the same reqs: whether sourcing turns more of its adds into hires than the inbound flow does.',
      'Adds still waiting for a recruiter screen: slow here is on the recruiter, not the sourcer.',
      'Open reqs that got no sourced add in the range.',
    ],
    watchOutFor: [...(report?.caveats ?? []), ...(outreachOn ? OUTREACH_CAVEATS : [])],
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

interface OrgViewProps {
  report: SourcerReport;
  mask: Mask;
  range: string;
  onDrill: OpenDrill;
  onPick: (s: SourcerRow) => void;
  /** The team's Juicebox outreach over the range. */
  outreach: OutreachSummary;
  isAdmin: boolean;
  onOpenUncredited: OpenUncredited;
}

function OrgView({ report, mask, range, onDrill, onPick, outreach, isAdmin, onOpenUncredited }: OrgViewProps) {
  const o = report.org;
  const u = o.uncreditedSourced;
  const { state } = useDashboard();
  const { openEvidence } = useEvidence();
  const navigate = useNavigate();
  const { candidates, requisitions, users } = state.dataStore;
  const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  const linesOn = useReportingLinesOn();
  // The same rule the report counts with, so the drill lists every row the cell counted.
  const openCoverage = (c: CoverageRow) => {
    const addedInRange = candidates.filter(x => x.req_id === c.reqId && !isSourcedCredit(x) && !!x.applied_at && x.applied_at >= report.period.start && x.applied_at <= report.period.end);
    const inbound = addedInRange
      .filter(x => isInboundApplication(x))
      .map(x => evidenceRowOf(x, lookup, { at: x.applied_at }));
    const referrals = addedInRange
      .filter(x => isReferralApplication(x))
      .map(x => evidenceRowOf(x, lookup, { at: x.applied_at }));
    const uncredited = addedInRange
      .filter(x => isUncreditedSourced(x))
      .map(x => evidenceRowOf(x, lookup, { at: x.applied_at }));
    openEvidence({
      title: c.reqTitle,
      subtitle: 'Sourcers',
      description: `No sourced application (credited to someone, on a sourcing channel) was added to this req in ${range}. These are the inbound applicants it received in the same range, credited or not${referrals.length ? ', its referrals' : ''}${uncredited.length ? ', and the applications on a sourcing channel that name no one' : ''}.`,
      sections: [
        evidenceSection('inbound', 'Inbound applicants', inbound, 'Applied on'),
        ...(referrals.length ? [evidenceSection('referrals', 'Referrals', referrals, 'Applied on', 'source')] : []),
        ...(uncredited.length ? [evidenceSection('uncredited', UNCREDITED_LABEL, uncredited, 'Added on', 'source')] : []),
      ],
      note: c.lastSourcedAt ? `Last sourced add ${formatDate(c.lastSourcedAt)}${c.lastSourcedBy ? ` (${mask(c.lastSourcedBy, 'name')})` : ''}.` : 'This req has never had a sourced add.',
    });
  };
  // The reqs the sourced cohort touched: the funnel's three rows are all on these.
  const touchedReqs = useMemo(() => new Set(report.ledger.map(r => r.reqId)), [report.ledger]);
  const [sortColumn, setSortColumn] = useState<string>('added');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const rows = useMemo(() => {
    const val = (s: SourcerRow): number => {
      switch (sortColumn) {
        case 'prospects': return s.prospects;
        case 'reqs': return s.reqs;
        case 'screened': return rate(s.funnel.screened, s.funnel.added) ?? -1;
        case 'submitted': return rate(s.funnel.submitted, s.funnel.added) ?? -1;
        case 'hired': return s.funnel.hired;
        case 'hiresInRange': return s.hiresInRange;
        case 'yield': return rate(s.funnel.hired, s.funnel.added) ?? -1;
        case 'inbound': return rate(s.inbound.hired, s.inbound.added) ?? -1;
        case 'screen': return s.medianDaysToScreen ?? -1;
        case 'unscreened': return s.unscreened;
        case 'sat': return s.screensSat;
        default: return s.added;
      }
    };
    const dir = sortDirection === 'asc' ? 1 : -1;
    return [...report.sourcers].sort((a, b) => (val(a) - val(b)) * dir || byName(a.name, b.name));
  }, [report.sourcers, sortColumn, sortDirection]);
  const table = useTablePagination(rows, 25, [sortColumn, sortDirection]);
  // Oldest uncovered req first by default. An unknown date sorts last either
  // way; "never credited" is older than any credit.
  const [coverageSort, setCoverageSort] = useState<{ column: string; direction: SortDirection }>({ column: 'opened', direction: 'asc' });
  const uncovered = useMemo(() => {
    const dir = coverageSort.direction === 'asc' ? 1 : -1;
    const value = (c: CoverageRow): number | null => {
      switch (coverageSort.column) {
        case 'opened': return c.openedAt ? c.openedAt.getTime() : null;
        case 'inbound': return c.inboundInRange;
        case 'uncredited': return c.uncreditedInRange ?? null;
        case 'last': return c.lastSourcedAt ? c.lastSourcedAt.getTime() : Number.NEGATIVE_INFINITY;
        default: return null;
      }
    };
    return report.coverage.filter(c => c.sourcedInRange === 0).sort((a, b) => {
      if (coverageSort.column === 'req') return byName(a.reqTitle, b.reqTitle) * dir;
      const va = value(a);
      const vb = value(b);
      if (va === null || vb === null) return va === vb ? byName(a.reqTitle, b.reqTitle) : va === null ? 1 : -1;
      return (va - vb) * dir || byName(a.reqTitle, b.reqTitle);
    });
  }, [report.coverage, coverageSort]);
  const coverageTable = useTablePagination(uncovered, 25, [coverageSort]);
  const allRows = report.ledger;
  const ledger = (title: string, description: string, rowsIn: SourcedApplicationRow[]): SourcerDrill => ({ title, description, rows: rowsIn });
  // Everyone on the Sourcers tile: the adds, then the hires that are not also adds.
  const addIds = new Set(allRows.map(r => r.candidateId));
  const addsAndHires: SourcedApplicationRow[] = [...allRows, ...report.hires.filter(r => !addIds.has(r.candidateId))];

  const columns: DataTableColumn<SourcerRow>[] = [
    { key: 'name', header: 'Sourcer', render: s => <span className="text-sm font-medium text-foreground truncate" {...personLineProps(s.sourcerId, linesOn)}>{mask(s.name, 'name')}</span> },
    { key: 'added', header: 'Added', align: 'right', sortable: true, width: '80px', cellClass: 'tabular-nums', title: 'Sourced applications credited to them (on a sourcing channel), added in the range', render: s => s.added },
    { key: 'prospects', header: 'Prospects', align: 'right', sortable: true, width: '90px', cellClass: 'tabular-nums text-muted-foreground', title: 'Found and attached before applying', render: s => s.prospectUnknown === s.added ? NA : s.prospects },
    { key: 'reqs', header: 'Reqs', align: 'right', sortable: true, width: '70px', cellClass: 'tabular-nums text-muted-foreground', render: s => s.reqs },
    { key: 'screened', header: 'Screened', align: 'right', sortable: true, width: '90px', cellClass: 'tabular-nums', title: 'Share of adds that reached a recruiter screen', render: s => pct(rate(s.funnel.screened, s.funnel.added)) },
    { key: 'submitted', header: 'To HM', align: 'right', sortable: true, width: '80px', cellClass: 'tabular-nums', title: 'Share of adds that reached the hiring manager', render: s => pct(rate(s.funnel.submitted, s.funnel.added)) },
    { key: 'hired', header: 'Hired', align: 'right', sortable: true, width: '70px', cellClass: 'tabular-nums', title: 'Adds in the range that were hired', render: s => s.funnel.hired },
    { key: 'hiresInRange', header: 'Hired in range', align: 'right', sortable: true, width: '110px', cellClass: 'tabular-nums', title: 'Their sourced candidates hired in the range, whenever they were added', render: s => s.hiresInRange },
    { key: 'yield', header: 'Yield', align: 'right', sortable: true, width: '80px', cellClass: 'tabular-nums', title: 'Hired ÷ added, this range', render: s => pct(rate(s.funnel.hired, s.funnel.added)) },
    { key: 'inbound', header: 'Inbound yield', align: 'right', sortable: true, width: '110px', cellClass: 'tabular-nums text-muted-foreground', title: 'Hired ÷ added for inbound applicants (not sourced, not a referral; credited or not) on the same reqs, same range', render: s => s.inbound.added > 0 ? `${pct(rate(s.inbound.hired, s.inbound.added))} of ${s.inbound.added}` : NA },
    { key: 'screen', header: 'To screen', align: 'right', sortable: true, width: '90px', cellClass: 'tabular-nums', title: 'Median days from add to first screen', render: s => days(s.medianDaysToScreen) },
    { key: 'unscreened', header: 'Waiting', align: 'right', sortable: true, width: '80px', cellClass: 'tabular-nums', title: 'Adds still active with no screen yet', render: s => <span className={s.unscreened > 0 ? 'text-warning' : 'text-muted-foreground'}>{s.unscreened}</span> },
    { key: 'sat', header: 'Screens sat', align: 'right', sortable: true, width: '100px', cellClass: 'tabular-nums text-muted-foreground', title: 'Screens and interviews they sat in the range', render: s => s.screensSat },
  ];
  // The muted tone sits on the table cell, not inside the value, so a phone
  // card (label muted, value in ink) reads every value at one weight.
  const coverageColumns: DataTableColumn<CoverageRow>[] = [
    // The title opens the role page; the rest of the row opens what the req did get.
    { key: 'req', header: 'Open req', sortable: true, render: c => <span className="text-sm text-foreground"><EntityLink kind="role" id={c.reqId} from="Sourcers">{c.reqTitle}</EntityLink></span> },
    { key: 'fn', header: 'Function', width: '150px', cellClass: 'text-sm text-muted-foreground', render: c => c.fn },
    { key: 'recruiter', header: 'Recruiter', width: '150px', cellClass: 'text-sm text-muted-foreground', render: c => c.recruiterName ? <PersonNameText name={c.recruiterName}>{mask(c.recruiterName, 'name')}</PersonNameText> : NA },
    { key: 'opened', header: 'Opened', sortable: true, width: '120px', cellClass: 'tabular-nums text-muted-foreground', render: c => formatDate(c.openedAt) },
    { key: 'inbound', header: 'Inbound in range', sortable: true, align: 'right', width: '140px', cellClass: 'tabular-nums', render: c => c.inboundInRange },
    // Named by the page's rule: these are not sourced (nobody is credited), so the header cannot say "Sourced".
    { key: 'uncredited', header: 'Sourcing channel, no credit', sortable: true, align: 'right', width: '170px', cellClass: 'tabular-nums', title: 'Applications on a sourcing channel that name no one, added in the range. They count as neither sourced nor inbound.', render: c => c.uncreditedInRange ?? NA },
    // Left-aligned text after two right-aligned counts: a gutter keeps "0" and "Never" from reading as one value.
    { key: 'last', header: 'Last sourced add', sortable: true, width: '230px', headerClass: 'pl-8', cellClass: 'pl-8 text-muted-foreground', render: c => c.lastSourcedAt ? <>{formatDate(c.lastSourcedAt)} · {c.lastSourcedBy ? <PersonNameText name={c.lastSourcedBy}>{mask(c.lastSourcedBy, 'name')}</PersonNameText> : NA}</> : 'Never' },
  ];

  const openAllUncredited = () => { if (u) onOpenUncredited(u.rows, UNCREDITED_LABEL, `Applications added ${range} on a sourcing channel that name no one, on the reqs the filters allow.`); };
  const openScreenedUncredited = () => {
    if (!u) return;
    // The same rule the count is kept by, so the drawer holds exactly the screened number.
    const screened = u.rows.filter(reachedScreen);
    onOpenUncredited(
      screened,
      UNCREDITED_LABEL,
      `Applications added ${range} on a sourcing channel that name no one, and that reached a recruiter screen or further at some point. The Stage column shows where each one is now.`,
      { subtitle: `${screened.length.toLocaleString()} reached a recruiter screen`, sectionLabel: REACHED_SCREEN_LABEL },
    );
  };
  const openAgentOutreach = () => openEvidence(outreachEvidence(outreach, { measure: 'contacted', enrolledBy: 'agent_auto', title: OUTREACH_LABELS.agentAuto }));
  // Nothing credited to a sourcer at all: the tiles, the funnel and the
  // sourcer table would be rows of zeros. One empty state says so, and the
  // uncovered reqs below still list what the reqs did get.
  const noCredit = o.added === 0 && o.sourcedHiresInRange === 0;
  const phone = useIsMobile();
  const uncreditedProps = u ? { uncredited: u, outreach, onOpenRows: openAllUncredited, onOpenScreened: openScreenedUncredited, onOpenAgentOutreach: openAgentOutreach } : null;

  return (
    <>
      {noCredit ? (
        <NoSourcedCreditState
          uncredited={u}
          range={range}
          outreach={outreach}
          onOpenRows={openAllUncredited}
          onOpenScreened={openScreenedUncredited}
          onOpenAgentOutreach={openAgentOutreach}
        />
      ) : (<>
      <MobileKpiGrid mobileVisible={4} desktopCols="sm:grid-cols-3 lg:grid-cols-6">
        <KPICardV2 label="Sourced" value={o.added} subtitle={`${o.prospects} prospects`} helpText={`${SOURCED_RULE} Added in the date range.`} onClick={() => onDrill(ledger('Sourced candidates', `Every sourced application (credited to someone, on a sourcing channel), added ${range}.`, allRows))} />
        <KPICardV2 label="Sourcers" helpText={SOURCERS_TILE_HELP.sourcers} value={o.sourcers} subtitle="With a sourced add or hire in range" onClick={() => onDrill(ledger('Sourcers', `Every sourced add in ${range}, and every sourced hire in it added earlier; the sourcers are the distinct names in the Sourcer column.`, addsAndHires))} />
        <KPICardV2 label="Sourced hires" helpText={SOURCERS_TILE_HELP.sourcedHires} value={o.sourcedHiresInRange} subtitle="Hired in range, any add date" onClick={() => onDrill(ledger('Sourced hires', `Sourced candidates hired in ${range}, whenever they were added.`, report.hires))} />
        <KPICardV2 label="Yield vs inbound" value={pct(rate(o.sourcedFunnel.hired, o.sourcedFunnel.added))} subtitle={`Inbound ${pct(rate(o.inboundFunnel.hired, o.inboundFunnel.added))} of ${o.inboundFunnel.added} on the same reqs`} helpText="Hired ÷ added for the range's sourced cohort, beside inbound applicants (not sourced, not a referral; credited or not) on the reqs sourcers touched." onClick={() => onDrill(ledger('Sourced cohort', `Sourced adds in ${range}, hired first.`, [...allRows].sort((a, b) => Number(b.outcome === 'hired') - Number(a.outcome === 'hired'))))} />
        <KPICardV2 label="To first screen" value={days(o.medianDaysToScreen)} subtitle="Median, sourced adds" helpText="Days from the add to the recruiter's first screen." onClick={() => onDrill(ledger('Time to first screen', 'Sourced adds with a screen, slowest first; those still waiting are marked.', [...allRows].sort((a, b) => (b.daysToScreen ?? 1e9) - (a.daysToScreen ?? 1e9))))} />
        <KPICardV2 label="Uncovered reqs" helpText={SOURCERS_TILE_HELP.uncovered} value={o.uncoveredOpenReqs} subtitle={`of ${o.openReqs} open`} accent={o.uncoveredOpenReqs > 0 ? 'warning' : undefined} noEvidence="These reqs had no sourced add in the range; the list of reqs is below, and each row opens what they did get: inbound applicants, referrals, and applications on a sourcing channel that name no one." />
      </MobileKpiGrid>

      {/* On a phone the tiles keep one line, the count with View; the rest
          sits under the comparison below. */}
      {uncreditedProps && <UncreditedSourcedNotice {...uncreditedProps} layout={phone ? 'line' : 'full'} />}

      <FunnelCompare
        sourced={{ funnel: o.sourcedFunnel, onOpen: () => onDrill(ledger('Sourced candidates', `Every sourced application (credited to someone, on a sourcing channel), added ${range}.`, allRows)) }}
        inbound={o.inboundFunnel}
        uncredited={u ? {
          funnel: u.sameReqsFunnel,
          onOpen: () => onOpenUncredited(u.rows.filter(r => touchedReqs.has(r.reqId)), `${UNCREDITED_LABEL} · same reqs`, `Applications added ${range} on a sourcing channel that name no one, on the reqs sourcers touched.`),
        } : undefined}
        referrals={o.referrals && o.referrals.sameReqsFunnel.added > 0 ? {
          funnel: o.referrals.sameReqsFunnel,
          onOpen: () => onDrill(ledger('Referrals · same reqs', `Referrals added ${range} on the reqs sourcers touched, whoever Greenhouse credits. A referral a recruiter loaded is still a referral, not sourced.`, o.referrals!.rows.filter(r => touchedReqs.has(r.reqId)))),
        } : undefined}
        title="Sourced vs inbound, same reqs, same range"
      />
      {phone && uncreditedProps && <UncreditedSourcedNotice {...uncreditedProps} layout="detail" />}

      <section>
        <LabelTitle className="mb-3 pb-2 border-b border-border/50 flex items-center gap-2"><Users className="w-4 h-4 text-muted-foreground" aria-hidden="true" />Sourcers</LabelTitle>
        {rows.length === 0 ? <EmptyStateV2 size="sm" title="No sourced applications in the range" description="No application credited to someone on a sourcing channel was added in this window." /> : (
          <DataTableV2<SourcerRow>
            columns={columns}
            data={table.pageRows}
            pagination={table.pagination}
            keyExtractor={s => s.sourcerId}
            onRowClick={onPick}
            sortColumn={sortColumn}
            sortDirection={sortDirection}
            onSort={(c, d) => { setSortColumn(c); setSortDirection(d); }}
            density="compact"
            caption="Sourcers: adds, funnel, yield against inbound, time to screen"
            rowLabel={s => mask(s.name, 'name')}
            mobileCards={{ titleKey: 'name', primaryKeys: ['added', 'hiresInRange', 'yield', 'screen'], disclosureLabel: 'All measures', mobilePageSize: 8 }}
            minWidth="1290px"
          />
        )}
      </section>
      </>)}

      {/* A page-level table sits in a titled panel, as every other table does. */}
      <section className="glass-panel p-4">
        <SectionHeaderV2 title="Open reqs with no sourced add in range" help={SOURCERS_TILE_HELP.uncovered} badge={<Badge tone="neutral">{uncovered.length.toLocaleString()}</Badge>} />
        {uncovered.length === 0 ? <p className="text-sm text-muted-foreground">Every open req had at least one sourced add in the range.</p> : (
          <DataTableV2<CoverageRow>
            columns={coverageColumns}
            data={coverageTable.pageRows}
            pagination={coverageTable.pagination}
            keyExtractor={c => c.reqId}
            onRowClick={openCoverage}
            rowLabel={c => c.reqTitle}
            sortColumn={coverageSort.column}
            sortDirection={coverageSort.direction}
            onSort={(column, direction) => setCoverageSort({ column, direction })}
            density="compact"
            caption="Open reqs with no sourced add in the date range"
            mobileCards={{ titleKey: 'req', primaryKeys: ['recruiter', 'inbound', 'last'], disclosureLabel: 'More', mobilePageSize: 8 }}
            minWidth="1070px"
          />
        )}
      </section>

      {outreach.status.kind === 'not_connected' && isAdmin && (
        <Notice
          tone="neutral"
          role="none"
          compact
          action={<Button variant="secondary" onClick={() => navigate(JUICEBOX_SETTINGS_PATH)} fullWidthOnMobile>Connect in Settings</Button>}
        >
          Juicebox is not connected, so Sourcers shows no outreach.
        </Notice>
      )}
    </>
  );
}

interface FunnelCompareProps {
  /** The sourced cohort, and how to open its rows. */
  sourced: { funnel: SourcerFunnel; onOpen: () => void };
  inbound: SourcerFunnel;
  /** 'Sourced, no sourcer credit' on the same reqs, as its own row; absent from reports built before the group existed. */
  uncredited?: { funnel: SourcerFunnel; onOpen: () => void };
  /** Referrals on the same reqs, their own row; absent from reports built before the group existed. */
  referrals?: { funnel: SourcerFunnel; onOpen: () => void };
  title: string;
}

interface CohortRow {
  key: 'sourced' | 'uncredited' | 'referrals' | 'inbound';
  label: string;
  funnel: SourcerFunnel;
  /** Opens the applications behind the row; inbound is counted, not listed, in this report. */
  onOpen?: () => void;
  openLabel?: string;
}

const FUNNEL_STEPS: Array<{ key: keyof SourcerFunnel; label: string }> = [
  { key: 'added', label: 'Added' }, { key: 'screened', label: 'Screened' }, { key: 'submitted', label: 'To HM' },
  { key: 'onsite', label: 'Onsite' }, { key: 'offered', label: 'Offer' }, { key: 'hired', label: 'Hired' },
];

/** How the funnel counts (furthest stage, percentages of added) is in the page's help. */
function FunnelCompare({ sourced, inbound, uncredited, referrals, title }: FunnelCompareProps) {
  const [sort, setSort] = useState<{ column: string; direction: SortDirection } | null>(null);
  const cohorts: CohortRow[] = [
    { key: 'sourced', label: 'Sourced', funnel: sourced.funnel, onOpen: sourced.onOpen, openLabel: `Sourced: see the ${sourced.funnel.added} applications` },
    ...(uncredited ? [{ key: 'uncredited' as const, label: UNCREDITED_LABEL, funnel: uncredited.funnel, onOpen: uncredited.onOpen, openLabel: `${UNCREDITED_LABEL}: see the ${uncredited.funnel.added} applications` }] : []),
    ...(referrals ? [{ key: 'referrals' as const, label: 'Referrals', funnel: referrals.funnel, onOpen: referrals.onOpen, openLabel: `Referrals: see the ${referrals.funnel.added} applications` }] : []),
    { key: 'inbound', label: 'Inbound', funnel: inbound },
  ];
  // Cohorts in their fixed order until a column is sorted.
  const rows = sort
    ? [...cohorts].sort((a, b) => (sort.column === 'cohort' ? byName(a.label, b.label) : a.funnel[sort.column as keyof SourcerFunnel] - b.funnel[sort.column as keyof SourcerFunnel]) * (sort.direction === 'asc' ? 1 : -1))
    : cohorts;
  const columns: DataTableColumn<CohortRow>[] = [
    {
      key: 'cohort', header: 'Cohort', sortable: true, width: '220px',
      render: r => r.onOpen ? (
        <button
          type="button"
          onClick={r.onOpen}
          aria-label={r.openLabel}
          className={`min-h-[44px] md:min-h-0 rounded text-left hover:text-foreground hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${r.key === 'sourced' ? 'text-foreground' : 'text-muted-foreground'}`}
        >
          {r.label}
        </button>
      ) : <span className="text-muted-foreground">{r.label}</span>,
    },
    ...FUNNEL_STEPS.map((s): DataTableColumn<CohortRow> => ({
      key: s.key, header: s.label, align: 'right', sortable: true, cellClass: 'tabular-nums',
      // The count first, its share of added under it, so each column scans as one number.
      render: r => s.key === 'added' ? <span className="text-foreground">{r.funnel.added.toLocaleString()}</span> : (
        <span className="inline-flex flex-col items-end leading-tight">
          <span className="text-foreground">{r.funnel[s.key].toLocaleString()}</span>
          <span className="text-xs text-muted-foreground">{pct(rate(r.funnel[s.key], r.funnel.added))}</span>
        </span>
      ),
    })),
  ];
  return (
    <section>
      <LabelTitle className="mb-3 pb-2 border-b border-border/50">{title}</LabelTitle>
      <DataTableV2<CohortRow>
        columns={columns}
        data={rows}
        keyExtractor={r => r.key}
        sortColumn={sort?.column}
        sortDirection={sort?.direction}
        onSort={(column, direction) => setSort({ column, direction })}
        noEvidence="A cohort's name opens its applications: the sourced adds and those that name no sourcer. Inbound applicants are counted from the same reqs, not listed, in this report."
        density="compact"
        caption={title}
        mobileCards={{ titleKey: 'cohort', primaryKeys: ['added', 'screened', 'submitted', 'hired'], disclosureLabel: 'Every stage', mobilePageSize: 0, defaultSortLabel: 'Sourced first' }}
        minWidth="620px"
      />
    </section>
  );
}

interface SourcerViewProps {
  report: SourcerReport;
  pick: SourcerPick | null;
  mask: Mask;
  range: string;
  onDrill: OpenDrill;
  /** The team's Juicebox outreach over the range. */
  outreach: OutreachSummary;
  /** The chosen person's outreach, whatever the Recruiters filter says; null when no Juicebox user's email is theirs. */
  personOutreach: OutreachSummary | null;
  isAdmin: boolean;
  onOpenUncredited: OpenUncredited;
  /** A phone's sourcer picker, shown as the view's title in place of the name. */
  picker?: React.ReactNode;
}

function SourcerView({ report, pick, mask, range, onDrill, outreach, personOutreach, isAdmin, onOpenUncredited, picker }: SourcerViewProps) {
  const linesOn = useReportingLinesOn();
  if (!pick) return <>{picker}<EmptyStateV2 size="sm" icon={Users} title="No sourcer chosen" description="Choose a sourcer to see where their time went." /></>;
  const name = mask(pick.name, 'name');
  const row = pick.sourcer;
  const band = <SourcerOutreachBand team={outreach} summary={personOutreach} name={name} isAdmin={isAdmin} />;
  if (!row) {
    return (
      <>
        {picker ?? (
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-base font-medium text-foreground" {...personLineProps(pick.id, linesOn)}>{name}</span>
          </div>
        )}
        {band}
        <p className="text-sm text-muted-foreground">No sourced applications credited to {name} in Greenhouse in {range}.</p>
      </>
    );
  }
  const mine = report.ledger.filter(r => r.sourcerId === row.sourcerId);
  const own = (title: string, description: string, rows: SourcedApplicationRow[]): SourcerDrill => ({ title: `${name} · ${title}`, description, rows });
  const noAdds = row.added === 0;
  const max = Math.max(1, ...row.byReq.flatMap(r => r.weeks));
  const weekEnd = (w: Date) => new Date(w.getTime() + 7 * 86400000);
  const inWeek = (d: Date, w: Date) => d >= w && d < weekEnd(w);
  const myReqs = new Set(row.byReq.map(r => r.reqId));
  const uncreditedRows = report.org.uncreditedSourced?.rows.filter(r => myReqs.has(r.reqId)) ?? [];

  return (
    <>
      {picker ? (
        <div className="space-y-1">
          {picker}
          <p className="px-1 text-sm text-muted-foreground">{pct(row.share)} of everything sourced</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-base font-medium text-foreground" {...personLineProps(pick.id, linesOn)}>{name}</span>
          <span className="text-sm text-muted-foreground">{pct(row.share)} of everything sourced</span>
        </div>
      )}
      {band}
      <MobileKpiGrid mobileVisible={4} desktopCols="sm:grid-cols-4 lg:grid-cols-8">
        <KPICardV2 label="Added" helpText={SOURCERS_TILE_HELP.added} value={row.added} subtitle={`${row.reqs} reqs · ${row.functions} functions`} onClick={() => onDrill(own('adds', `Sourced applications credited to ${name}, added ${range}.`, mine))} />
        <KPICardV2 label="Prospects" value={row.prospectUnknown === row.added ? NA : row.prospects} subtitle={noAdds ? 'No adds in range' : row.prospectUnknown === row.added ? 'Flag not synced yet' : `${pct(rate(row.prospects, row.added - row.prospectUnknown))} of adds`} helpText="Found and attached to the job before applying." onClick={() => onDrill(own('prospects', 'Adds the ATS marks as prospects.', mine.filter(r => r.prospect === true)))} />
        <KPICardV2 label="Screened" helpText={SOURCERS_TILE_HELP.screened} value={pct(rate(row.funnel.screened, row.funnel.added))} subtitle={`${row.funnel.screened} of ${row.funnel.added}`} onClick={() => onDrill(own('screened', 'Adds that reached a recruiter screen or further.', mine.filter(reachedScreen)))} />
        <KPICardV2 label="Hired" helpText={SOURCERS_TILE_HELP.hired} value={row.funnel.hired} subtitle={`Yield ${pct(rate(row.funnel.hired, row.funnel.added))} · inbound ${pct(rate(row.inbound.hired, row.inbound.added))}`} onClick={() => onDrill(own('hires', 'Adds in the range that were hired.', mine.filter(r => r.outcome === 'hired')))} />
        <KPICardV2 label="Hired in range" helpText={SOURCERS_TILE_HELP.hiredInRange} value={row.hiresInRange} subtitle="Whenever they were added" onClick={() => onDrill(own('hired in range', `Sourced candidates hired in ${range}, whenever they were added.`, report.hires.filter(r => r.sourcerId === row.sourcerId)))} />
        <KPICardV2 label="To first screen" helpText={SOURCERS_TILE_HELP.toFirstScreen} value={days(row.medianDaysToScreen)} subtitle="Median" onClick={() => onDrill(own('time to screen', 'Slowest first; still waiting marked.', [...mine].sort((a, b) => (b.daysToScreen ?? 1e9) - (a.daysToScreen ?? 1e9))))} />
        <KPICardV2 label="Waiting" helpText={SOURCERS_TILE_HELP.waiting} value={row.unscreened} accent={row.unscreened > 0 ? 'warning' : undefined} onClick={() => onDrill(own('waiting for a screen', 'Active adds with no recruiter screen recorded.', mine.filter(r => r.outcome === 'active' && !reachedScreen(r))))} />
        <KPICardV2 label="Screens sat" helpText={SOURCERS_TILE_HELP.screensSat} value={row.screensSat} subtitle="In range" noEvidence="Interviews are not sourced applications; the Interviewers report opens each one." />
      </MobileKpiGrid>

      <section>
        <LabelTitle className="mb-3 pb-2 border-b border-border/50">Where the weeks went — candidates added, by req</LabelTitle>
        {row.byReq.length === 0 ? <p className="text-sm text-muted-foreground">Nothing added in the range.</p> : (
          <div className="overflow-x-auto scroll-fade-x rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50" role="region" aria-label="Candidates added per week per requisition" tabIndex={0}>
            <table className="text-sm min-w-[720px]">
              <caption className="sr-only">Candidates added per week per req</caption>
              <thead>
                <tr className="text-xs font-medium text-muted-foreground border-b border-border/50">
                  <th className="text-left py-2 pr-3 font-semibold sticky left-0 bg-background">Req</th>
                  {report.weeks.map(w => <th key={w.toISOString()} className="text-center py-2 px-1 font-semibold whitespace-nowrap">{weekLabel(w)}</th>)}
                  <th className="text-right py-2 pl-3 font-semibold">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {row.byReq.map(r => (
                  <tr key={r.reqId}>
                    <td className="py-1 pr-3 sticky left-0 bg-background">
                      {/* The cell opens this req's adds; its title's link, over the button, opens the role page, and the rest of the cell is the button's. */}
                      <div className="relative">
                        <button type="button" aria-label={`${r.reqTitle}: adds on this req`} className="absolute inset-0 w-full rounded outline-none focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-muted/30" onClick={() => onDrill(own(r.reqTitle, `Adds on this req, ${range}.`, mine.filter(x => x.reqId === r.reqId)))} />
                        <div className="pointer-events-none relative min-h-[44px] text-left text-sm text-foreground md:min-h-0">
                          <span className="block max-w-[260px] [&_button]:pointer-events-auto"><EntityLink kind="role" id={r.reqId} from="Sourcers"><span className="block min-w-0 truncate">{r.reqTitle}</span></EntityLink></span>
                          <span className="block text-xs text-muted-foreground">{r.open ? 'Open' : 'Closed'} · {r.recruiterName ? mask(r.recruiterName, 'name') : NA} · {r.screened} screened · {r.hired} hired</span>
                        </div>
                      </div>
                    </td>
                    {r.weeks.map((n, i) => (
                      <td key={i} className="py-1 px-1 text-center tabular-nums">
                        {n > 0 ? (
                          <button
                            type="button"
                            className="w-9 h-9 rounded-md text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                            style={{ backgroundColor: `hsl(var(--info) / ${0.15 + 0.6 * (n / max)})` }}
                            aria-label={`${r.reqTitle}, week of ${weekLabel(report.weeks[i])}: ${n} added`}
                            onClick={() => onDrill(own(`${r.reqTitle} · week of ${weekLabel(report.weeks[i])}`, `${n} added that week.`, mine.filter(x => x.reqId === r.reqId && inWeek(x.addedAt, report.weeks[i]))))}
                          >{n}</button>
                        ) : <span className="text-muted-foreground/40">·</span>}
                      </td>
                    ))}
                    <td className="py-1 pl-3 text-right tabular-nums text-foreground">{r.added}</td>
                  </tr>
                ))}
                <tr className="border-t border-border/50">
                  <td className="py-2 pr-3 text-xs text-muted-foreground sticky left-0 bg-background">All reqs</td>
                  {row.byWeek.map((n, i) => <td key={i} className="py-2 px-1 text-center tabular-nums text-muted-foreground">{n || ''}</td>)}
                  <td className="py-2 pl-3 text-right tabular-nums text-foreground">{row.added}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-xs text-muted-foreground">Darker is more added that week.</p>
      </section>

      <FunnelCompare
        sourced={{ funnel: row.funnel, onOpen: () => onDrill(own('adds', `Sourced applications credited to ${name}, added ${range}.`, mine)) }}
        inbound={row.inbound}
        uncredited={row.uncredited ? {
          funnel: row.uncredited,
          onOpen: () => onOpenUncredited(uncreditedRows, `${UNCREDITED_LABEL} · ${name}'s reqs`, `Applications added ${range} on the reqs ${name} sourced for, on a sourcing channel but naming no one.`),
        } : undefined}
        title={`${name} vs inbound on the same reqs`}
      />
    </>
  );
}
