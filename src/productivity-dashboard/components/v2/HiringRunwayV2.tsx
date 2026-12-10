/**
 * HiringRunwayV2 — "have we done enough?"
 *
 * One sentence answers it: at the team's screening pace, and given what is
 * already in the pipeline, how many hires land inside the horizon against
 * the openings still open — and if that is short, how many more screens a
 * week would close it and whether the team has room for them.
 *
 * Every number here is measured by hiringRunwayService; this file only
 * decides how to say it. "Show your work" opens the full chain.
 */

import React, { useMemo, useState } from 'react';
import { Route, FileText, CheckCircle, AlertTriangle, HelpCircle, ChevronRight } from 'lucide-react';
import { LabelTitle } from './HeadingsV2';
import { CommandCenterSectionHeader } from './CommandCenterSectionHeader';
import { Button, Segmented, Badge, Disclosure, IconButton, InfoTip } from '../common/controls';
import { DataTableV2, type DataTableColumn } from './table/DataTableV2';
import type { SortDirection } from './table/SortableHeaderV2';
import { GlassDrawer } from '../common/GlassDrawer';
import { NA } from './format';
import { useMask } from '../../contexts/DataMaskingContext';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useEvidence } from './evidence';
import { evidenceLookup, evidenceRowsForIds, evidenceRowsForRefs, evidenceSection, requisitionEvidenceSection } from '../../services/evidenceRows';
import {
  RUNWAY_HORIZON_OPTIONS,
  RUNWAY_PACE_WEEKS,
  RUNWAY_YIELD_WINDOW_DAYS,
  type HiringRunway,
  type RunwayHorizonWeeks,
  type RunwayRecruiterRow,
} from '../../services/hiringRunwayService';
import { ABANDONED_STAGE_DAYS } from '../../services/reqHealthService';
import { CanonicalStage } from '../../types';
import type { RunwayHorizonRecord, RunwayTrackPoint, RunwayTrackRecord } from '../../services/runwayTrackRecord';
import { one, whole, wholeHiresShort, runwayVerdict, runwayTrackRecordSentence } from './runwayVerdict';
import { EntityLink } from './common/EntityLink';
export { runwayVerdict, runwayTrackRecordSentence, wholeHiresDue, wholeHiresShort } from './runwayVerdict';
export type { RunwayVerdict } from './runwayVerdict';

interface HiringRunwayV2Props {
  runway: HiringRunway | null;
  horizonWeeks: RunwayHorizonWeeks;
  onHorizonChange: (weeks: RunwayHorizonWeeks) => void;
  computing?: boolean;
  onViewCapacity?: () => void;
  /** Open reqs that look finished (every opening hired, or quiet a long time), and what opens them. */
  looksFinished?: { count: number; onOpen: () => void };
  /** How past forecasts did (the whole organization only: a filtered view has none). */
  trackRecord?: RunwayTrackRecord | null;
  /** The verdict is already the page's answer above, with the screens that close the gap: the card starts at the bar instead of saying it twice. */
  answeredAbove?: boolean;
}

const STAGE_LABEL: Partial<Record<CanonicalStage, string>> = {
  [CanonicalStage.SCREEN]: 'Screen',
  [CanonicalStage.HM_SCREEN]: 'HM Screen',
  [CanonicalStage.ONSITE]: 'Onsite',
  [CanonicalStage.FINAL]: 'Final',
  [CanonicalStage.OFFER]: 'Offer',
};

const pct = (n: number) => `${Math.round(n * 100)}%`;
const day = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
/** The last day inside a half-open window that ends at midnight. */
const lastDay = (end: Date) => day(new Date(end.getTime() - 24 * 60 * 60 * 1000));

/** Recruiter rows per page: the home screen shows the first page, not every
 *  row. A phone card is four rows tall, so a phone pages by five. */
const RECRUITER_PAGE_SIZE = 10;
const RECRUITER_PAGE_SIZE_PHONE = 5;

/**
 * One of the four measured inputs, as a cell in the verdict card's strip.
 * The inputs explain the verdict, so they sit under it at a step below a KPI
 * tile. Built like KPICardV2: a button covers the cell and opens the rows the
 * service counted; the help control is its sibling, never its descendant.
 */
function RunwayStat({ label, value, subtitle, helpText, onClick, className = '' }: {
  label: string;
  value: string;
  subtitle: string;
  helpText: string;
  onClick: () => void;
  className?: string;
}) {
  const unknown = value === NA;
  return (
    <div className={`relative min-w-0 ${className}`}>
      <button
        type="button"
        aria-label={`${label}: ${value}`}
        onClick={onClick}
        className="absolute inset-0 w-full h-full rounded-lg transition-colors hover:bg-muted/30 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      />
      <div className="relative pointer-events-none px-3 py-2">
        <div className="flex items-center justify-between gap-1">
          <span className="text-sm font-medium leading-snug text-muted-foreground">{label}</span>
          <InfoTip content={<p className="text-xs">{helpText}</p>} side="top">
            <IconButton aria-label={`More info about ${label}`} className="pointer-events-auto -mr-2 -my-3" onClick={e => e.stopPropagation()}>
              <HelpCircle className="h-4 w-4" aria-hidden="true" />
            </IconButton>
          </InfoTip>
        </div>
        <div className={`mt-1 text-2xl font-semibold leading-tight tabular-nums tracking-tight ${unknown ? 'text-muted-foreground' : 'text-foreground'}`}>{value}</div>
        <div className="mt-0.5 text-xs text-muted-foreground">{subtitle}</div>
      </div>
    </div>
  );
}

/**
 * The verdict in a few words, for a folded section's one-line summary on a
 * phone: the same gap and horizon the card's headline states, or 'on pace'.
 * Null when the card itself cannot project.
 */
export function runwayVerdictShort(r: HiringRunway | null): string | null {
  if (!r || r.projection.expectedHires === null) return null;
  const p = r.projection;
  if (p.coverage !== null && p.coverage >= 1) return 'on pace';
  return `${wholeHiresShort(p.gap ?? 0)} short in ${p.horizonWeeks} wk`;
}

/**
 * The "Show your work" steps whose input the service could not measure. The
 * service's step values are plain numbers and it writes 0 where a measurement
 * is null, so the drawer could not tell a measured zero from a missing one;
 * the runway's own nullable fields can. Keyed by the step labels the service
 * emits (its tests pin them). Goes away once ProvenanceStep.value is nullable.
 */
export function unmeasuredStepLabels(r: HiringRunway): Set<string> {
  const p = r.projection;
  const H = p.horizonWeeks;
  const out = new Set<string>();
  if (r.supply.screensPerWeek === null) out.add('Screens per week');
  if (r.lag.medianDays === null) out.add('Screen to hire');
  if (r.yield.screensPerHire === null) out.add('Screens per hire');
  if (r.inFlight.expectedHires === null) out.add('Hires already in flight');
  if (p.hiresFromNewScreens === null) out.add(`Hires from new screens within ${H} weeks`);
  if (p.hiresInFlight === null) out.add(`In flight, due inside ${H} weeks`);
  if (p.expectedHires === null) out.add('Expected hires within horizon');
  if (p.requiredScreensPerWeek === null) out.add('Screens per week to close the gap');
  return out;
}

export function HiringRunwayV2({ runway, horizonWeeks, onHorizonChange, computing = false, onViewCapacity, looksFinished, trackRecord, answeredAbove = false }: HiringRunwayV2Props) {
  const { mask } = useMask();
  const { state } = useDashboard();
  const { candidates, requisitions, users } = state.dataStore;
  const { openEvidence } = useEvidence();
  const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  const candidateById = useMemo(() => new Map(candidates.map(c => [c.candidate_id, c])), [candidates]);
  const [showWork, setShowWork] = useState(false);
  const [sortColumn, setSortColumn] = useState<string>('openings');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [page, setPage] = useState(0);
  const isMobile = useIsMobile();

  const verdict = runway ? runwayVerdict(runway) : null;
  const record = trackRecord?.byHorizon[horizonWeeks] ?? null;
  const recordPoints = (trackRecord?.points ?? []).filter(pt => pt.horizonWeeks === horizonWeeks);

  // Every number opens the candidates the service counted for it; nothing is
  // re-derived here. `at` is the timestamp that put each row in the count.
  const stageEnteredAt = (c: { current_stage_entered_at: Date | null }) => c.current_stage_entered_at;
  const openPace = () => {
    if (!runway) return;
    const s = runway.supply;
    const kinds = s.byStatus
      ? `: ${s.byStatus.completed} marked done in Greenhouse, ${s.byStatus.held} held against a booking, ${s.byStatus.recorded} recorded by scorecard only`
      : '';
    openEvidence({
      title: 'Screening pace',
      description: `Screens held across the team in the ${s.windowWeeks} full weeks ${day(s.windowStart)} – ${lastDay(s.windowEnd)}${kinds}. The pace is the median week.`,
      sections: [evidenceSection('screens', 'Screens held', evidenceRowsForRefs(s.screens, candidateById, lookup, { stage: 'SCREEN' }), 'Screened on')],
      note: 'A candidate screened twice in the window appears twice: the pace counts screens, not people.',
    });
  };
  const openYield = () => {
    if (!runway) return;
    const y = runway.yield;
    openEvidence({
      title: 'Screens per hire',
      description: `${y.cohortScreens} screens held on ${y.cohortCandidates} candidates between ${day(y.cohortStart)} and ${day(y.cohortEnd)}, each old enough to be judged, and the hires among them.`,
      sections: [
        evidenceSection('screened', 'Screened in the cohort', evidenceRowsForRefs(y.cohortScreened, candidateById, lookup), 'First screened on'),
        evidenceSection('hired', 'Hired from those screens', evidenceRowsForIds(y.cohortHireIds, candidateById, lookup, c => c.hired_at), 'Hired on'),
      ],
      note: y.cohortScreens !== y.cohortCandidates ? 'Rows are candidates; a candidate screened more than once in the cohort counts as more than one screen.' : undefined,
    });
  };
  const openLag = () => {
    if (!runway) return;
    const l = runway.lag;
    openEvidence({
      title: 'Screen to hire',
      description: `Hires in the last ${RUNWAY_YIELD_WINDOW_DAYS} days; the median is measured over those with a screen held before the hire date.`,
      sections: [
        evidenceSection('with-screen', 'Hires with a screen on record', evidenceRowsForIds(l.hiresWithScreenIds, candidateById, lookup, c => c.hired_at), 'Hired on'),
        evidenceSection('without-screen', 'Hires with no screen on record', evidenceRowsForIds(l.hiresWithoutScreenIds, candidateById, lookup, c => c.hired_at), 'Hired on'),
      ],
    });
  };
  const openInFlight = () => {
    if (!runway) return;
    const f = runway.inFlight;
    const pr = runway.projection;
    openEvidence({
      title: 'In flight',
      description: `Active candidates on open reqs already past the screen as of ${day(runway.asOf)}, each weighted by how often a cohort candidate who reached their stage was hired, and timed by the cohort's median days from that stage to a hire, less the days already spent in it.`,
      sections: [
        ...(pr.inFlightWithinIds.length ? [evidenceSection('due', `Due inside ${pr.horizonWeeks} weeks`, evidenceRowsForIds(pr.inFlightWithinIds, candidateById, lookup, stageEnteredAt), 'In stage since')] : []),
        ...(pr.inFlightBeyondIds.length ? [evidenceSection('later', `Past the screen, due after ${pr.horizonWeeks} weeks`, evidenceRowsForIds(pr.inFlightBeyondIds, candidateById, lookup, stageEnteredAt), 'In stage since')] : []),
        evidenceSection('parked', `Left out: parked ${ABANDONED_STAGE_DAYS}+ days in stage`, evidenceRowsForIds(f.abandonedCandidateIds, candidateById, lookup, stageEnteredAt), 'In stage since'),
      ],
      note: f.unknownAge > 0 ? `${f.unknownAge} counted candidates carry no stage-entry date, so their age could not be judged.` : undefined,
    });
  };
  const openNoPipeline = () => {
    if (!runway) return;
    const d = runway.demand;
    openEvidence({
      title: 'Openings with nobody past the screen',
      description: `${d.openingsWithoutPipeline} openings on ${d.reqsWithoutPipelineIds.length} open reqs have no active candidate past the screen as of ${day(runway.asOf)}. Aggregate coverage cannot fill these; only new screens can.`,
      sections: [requisitionEvidenceSection('no-pipeline', 'Open reqs with nobody past the screen', d.reqsWithoutPipelineIds, lookup, evidenceRowsForIds(d.openReqCandidateIds, candidateById, lookup, stageEnteredAt))],
      note: 'Candidate records are the active applicants on these reqs who have not yet been screened.',
    });
  };
  const openRecruiterRow = (r: RunwayRecruiterRow) => {
    if (!runway) return;
    const name = mask(r.recruiterName, 'name');
    openEvidence({
      title: name,
      description: `Active candidates on ${name}'s open reqs, those past the screen and still moving, and the screens they held in the last ${runway.supply.windowWeeks} full weeks.`,
      sections: [
        evidenceSection('open-reqs', `On open reqs (${r.openings} openings)`, evidenceRowsForIds(r.openReqCandidateIds, candidateById, lookup, stageEnteredAt), 'In stage since', 'reqSummary'),
        evidenceSection('in-flight', 'In flight', evidenceRowsForIds(r.inFlightCandidateIds, candidateById, lookup, stageEnteredAt), 'In stage since'),
        evidenceSection('screens', `Screens held, last ${runway.supply.windowWeeks} full weeks`, evidenceRowsForRefs(r.screens, candidateById, lookup, { stage: 'SCREEN' }), 'Screened on'),
      ],
      note: 'Room for is a capacity-model figure: screens that still fit in the week at the observed pace. It has no candidate rows.',
    });
  };

  const rows = useMemo(() => {
    if (!runway) return [];
    const val = (r: RunwayRecruiterRow): number => {
      switch (sortColumn) {
        case 'pace': return r.screensPerWeek ?? -1;
        case 'inFlight': return r.expectedInFlight ?? -1;
        case 'headroom': return r.headroomScreens ?? -1;
        default: return r.openings;
      }
    };
    const dir = sortDirection === 'asc' ? 1 : -1;
    // Ties read in name order, numbers as numbers: Recruiter 2 before Recruiter 12.
    return [...runway.recruiters].sort((a, b) => (val(a) - val(b)) * dir || a.recruiterName.localeCompare(b.recruiterName, undefined, { numeric: true }));
  }, [runway, sortColumn, sortDirection]);
  // A narrower filter can leave the reader on a page that no longer exists.
  const pageSize = isMobile ? RECRUITER_PAGE_SIZE_PHONE : RECRUITER_PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const pagedRows = rows.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  const columns: DataTableColumn<RunwayRecruiterRow>[] = [
    // The name opens the recruiter page; the rest of the row opens their candidates and screens.
    { key: 'recruiter', header: 'Recruiter', sortable: false, render: r => <EntityLink kind="recruiter" id={r.recruiterId} from="Command Center" className="max-w-full text-sm text-foreground"><span className="block min-w-0 truncate" title={mask(r.recruiterName, 'name')}>{mask(r.recruiterName, 'name')}</span></EntityLink> },
    { key: 'openings', header: 'Openings', align: 'right', sortable: true, width: '100px', cellClass: 'tabular-nums', render: r => r.openings },
    { key: 'pace', header: 'Screens/wk', align: 'right', sortable: true, width: '110px', cellClass: 'tabular-nums text-muted-foreground', title: `Median of the last ${runway?.supply.windowWeeks ?? 3} full weeks`, render: r => r.screensPerWeek === null ? NA : r.screensPerWeek },
    { key: 'inFlight', header: 'In flight', align: 'right', sortable: true, width: '100px', cellClass: 'tabular-nums text-muted-foreground', title: 'Expected hires from candidates already past the screen on this recruiter\'s reqs', render: r => r.expectedInFlight === null ? NA : one(r.expectedInFlight) },
    { key: 'headroom', header: 'Room for', align: 'right', sortable: true, width: '100px', cellClass: 'tabular-nums text-muted-foreground', title: 'Screens that still fit in this recruiter\'s week, from the capacity model', render: r => r.headroomScreens === null ? NA : `+${r.headroomScreens}` },
  ];

  const toneIcon = verdict?.tone === 'success'
    ? <CheckCircle className="w-5 h-5 text-success shrink-0" aria-hidden="true" />
    : verdict?.tone === 'destructive'
      ? <AlertTriangle className="w-5 h-5 text-destructive shrink-0" aria-hidden="true" />
      : <HelpCircle className="w-5 h-5 text-muted-foreground shrink-0" aria-hidden="true" />;

  const p = runway?.projection;
  const barMax = p ? Math.max(p.demand, p.expectedHires ?? 0, 1) : 1;
  const inFlightW = p?.hiresInFlight != null ? (p.hiresInFlight / barMax) * 100 : 0;
  const newW = p?.hiresFromNewScreens != null ? (p.hiresFromNewScreens / barMax) * 100 : 0;
  const noScreenW = p?.hiresWithoutScreens != null ? (p.hiresWithoutScreens / barMax) * 100 : 0;
  const demandX = p ? (p.demand / barMax) * 100 : 100;
  const seg1 = Math.min(100, inFlightW);
  const seg2 = Math.min(100 - seg1, newW);
  const seg3 = Math.min(100 - seg1 - seg2, noScreenW);

  // With no cohort yield there is no expectation to describe: the tile shows a
  // dash and says so, instead of "Expected from 56 live candidates" over it.
  const inFlightSubtitle = runway && runway.inFlight.expectedHires === null
    ? `Not measurable yet · ${runway.inFlight.candidates.toLocaleString()} live candidates past the screen`
    : `Expected from ${(runway?.inFlight.candidates ?? 0).toLocaleString()} live candidates past the screen${runway && runway.inFlight.abandonedExcluded > 0 ? ` · ${runway.inFlight.abandonedExcluded.toLocaleString()} parked left out` : ''}${
      // Only when it differs from the tile's own figure: some land after the horizon.
      p && p.hiresInFlight !== null && runway && runway.inFlight.expectedHires !== null && one(p.hiresInFlight) !== one(runway.inFlight.expectedHires) ? ` · ${one(p.hiresInFlight)} due inside ${p.horizonWeeks} wk` : ''}`;
  const measurable = !!p && p.expectedHires !== null;
  const unmeasured = runway ? unmeasuredStepLabels(runway) : new Set<string>();
  // The sentence under the legend: what the bar leaves out, and how long all
  // of it takes at today's pace.
  const beyondNote = p && p.hiresInFlightBeyond !== null && p.hiresInFlightBeyond > 0
    ? `${one(p.hiresInFlightBeyond)} more in flight land after ${p.horizonWeeks} weeks.`
    : null;
  const clearNote = p && p.weeksToClearAtPace !== null
    ? `At this pace, counting every candidate in flight, all ${p.demand.toLocaleString()} openings fill in about ${whole(Math.ceil(p.weeksToClearAtPace))} weeks.`
    : null;

  // The four measured inputs. One element, shown under the verdict when the
  // runway projects and inside the fold when it cannot, so the two never drift.
  const inputTiles = runway ? (
    <>
      <RunwayStat
        label="Screening pace"
        value={runway.supply.screensPerWeek === null ? NA : whole(runway.supply.screensPerWeek)}
        subtitle={runway.supply.available ? `Per week · last ${runway.supply.windowWeeks} full weeks: ${runway.supply.weeklyCounts.join(', ')}` : 'No held screen interviews recorded in the window'}
        helpText="Median screens held per full week across the team: booked in Greenhouse, or recorded by a scorecard alone. The same window the capacity model uses. The current week is excluded because it is incomplete."
        onClick={openPace}
      />
      <RunwayStat
        className="border-l border-border/50"
        label="Screens per hire"
        value={runway.yield.screensPerHire === null ? NA : one(runway.yield.screensPerHire)}
        subtitle={runway.yield.screensPerHire === null
          ? 'Not measurable yet'
          : `${runway.yield.cohortScreens.toLocaleString()} screens → ${runway.yield.cohortHires.toLocaleString()} hires${runway.yield.flowScreensPerHire !== null ? ` · ${one(runway.yield.flowScreensPerHire)} counting the last ${RUNWAY_YIELD_WINDOW_DAYS} days` : ''}`}
        helpText="Of the screens held in a 180-day window that ended twice the median screen-to-hire lag ago — so every screen has had its chance — how many it took per hire. The period ratio beside it is simply hires ÷ screens over the last 180 days; when the two disagree, screening volume has been changing."
        onClick={openYield}
      />
      <RunwayStat
        className="md:border-l md:border-border/50"
        label="Screen to hire"
        value={runway.lag.medianDays === null ? NA : `${whole(runway.lag.medianDays)}d`}
        subtitle={runway.lag.hiresInWindow > 0
          ? `Median · ${runway.lag.hiresWithScreen} of ${runway.lag.hiresInWindow} recent hires had a screen`
          : 'No hires in the last 180 days'}
        helpText="Median days from a hired candidate's first screen to their hire date, over hires in the last 180 days. Hires with no screen on record — internal moves, referrals, or screens with neither a booking nor a scorecard — are projected separately at the rate they arrived. Screens run inside the last lag of the horizon land after it."
        onClick={openLag}
      />
      <RunwayStat
        className="border-l border-border/50"
        label="In flight"
        value={runway.inFlight.expectedHires === null ? NA : one(runway.inFlight.expectedHires)}
        subtitle={inFlightSubtitle}
        helpText="Active candidates on open reqs who are already past the screen and moved within the last 30 days, each weighted by how often a cohort candidate who reached their stage was hired. Candidates sitting 30+ days in a stage are abandoned by the same rule the ghost-candidate detector uses, and are not counted."
        onClick={openInFlight}
      />
    </>
  ) : null;

  // Who is producing, and who has room: a page at a time. Rendered on its own
  // when the runway projects, and inside the fold when it cannot.
  const capacityLink = onViewCapacity ? (
    <Button variant="ghost" size="sm" onClick={onViewCapacity} className="text-muted-foreground shrink-0">
      Capacity
      <ChevronRight className="h-4 w-4" aria-hidden="true" />
    </Button>
  ) : null;
  // On a phone the list is a second per-recruiter list on Home (Team capacity
  // is the first), so it folds behind "By recruiter (N)", which names it.
  const recruitersFolded = isMobile && measurable;
  const recruiterTable = runway && rows.length > 0 ? (
    <div className="glass-panel overflow-hidden">
              {/* Folded on a phone, the fold's summary is the title and the
                  Capacity link sits under the list, not in a row of its own. */}
              {!recruitersFolded && (
              <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-border">
                <div className="flex items-center gap-2 min-w-0">
                  <LabelTitle>By recruiter</LabelTitle>
                  <Badge tone="neutral">{rows.length.toLocaleString()}</Badge>
                </div>
                {/* Unmeasurable: the link sits beside the fold instead (below). */}
                {measurable && capacityLink}
              </div>
              )}
              {/* Who the rows are, and why Screens/wk does not add up to the team pace: in the section's "?". */}
              <DataTableV2<RunwayRecruiterRow>
                columns={columns}
                data={pagedRows}
                keyExtractor={r => r.recruiterId}
                sortColumn={sortColumn}
                sortDirection={sortDirection}
                onSort={(c, d) => { setSortColumn(c); setSortDirection(d); setPage(0); }}
                onRowClick={openRecruiterRow}
                density="compact"
                caption="Openings, screening pace, in-flight hires and screen headroom by recruiter"
                rowLabel={r => mask(r.recruiterName, 'name')}
                pagination={{ page: currentPage, pageSize, totalItems: rows.length, onPageChange: setPage }}
                // The page is the unit on a phone too: no second "show more" inside it.
                mobileCards={{ titleKey: 'recruiter', primaryKeys: ['openings', 'pace', 'inFlight', 'headroom'], mobilePageSize: 0 }}
                minWidth="560px"
              />
              {recruitersFolded && capacityLink && (
                <div className="flex justify-end px-2 pb-2">{capacityLink}</div>
              )}
    </div>
  ) : null;

  // The drawer is shared by both states of the section.
  const workDrawer = runway ? (
            <GlassDrawer
              open={showWork}
              title="Show your work"
              subtitle="Hiring runway"
              description="Every number, where it came from, and where it could mislead you."
              onClose={() => setShowWork(false)}
              size="md"
            >
              <div className="space-y-6">
                <div>
                  <LabelTitle className="mb-2">How it is computed</LabelTitle>
                  <ol className="space-y-3">
                    {runway.steps.map((step, i) => (
                      <li key={i} className="text-sm">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-foreground">{step.label}</span>
                          {/* A missing measurement is a dash, never a 0: the
                              tiles above already say "—" for the same input. */}
                          <span className={`tabular-nums ${unmeasured.has(step.label) ? 'text-muted-foreground' : 'text-foreground'}`}>{unmeasured.has(step.label) ? NA : step.value}</span>
                        </div>
                        <div className="tabular-nums text-xs text-muted-foreground break-words">{step.formula}</div>
                        {step.sourceDetail && (
                          <div className="text-xs text-muted-foreground">
                            {step.sourceDetail}{' '}
                            <span className={`px-1 rounded ${step.source === 'observed' ? 'bg-success/20 text-success' : step.source === 'config' ? 'bg-info/20 text-info' : 'bg-muted text-muted-foreground'}`}>{step.source}</span>
                          </div>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>

                <div>
                  <LabelTitle className="mb-2">How far screened candidates got</LabelTitle>
                  <p className="text-xs text-muted-foreground mb-2">
                    Cohort of {runway.yield.cohortCandidates} candidates screened between {runway.yield.cohortStart.toLocaleDateString()} and {runway.yield.cohortEnd.toLocaleDateString()}.
                    The hire rate at each stage is what weights in-flight candidates.
                  </p>
                  <ul className="divide-y divide-border/50 text-sm">
                    {runway.yield.reach.map(r => (
                      <li key={r.stage} className="py-1.5 flex items-center justify-between gap-3 tabular-nums">
                        <span className="text-foreground">Reached {STAGE_LABEL[r.stage] ?? r.stage}</span>
                        <span className="text-muted-foreground">{r.reached} · {r.hired} hired · {r.hireRate === null ? NA : pct(r.hireRate)}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {runway.caveats.length > 0 && (
                  <div>
                    <LabelTitle className="mb-2">Where this could mislead you</LabelTitle>
                    <ul className="space-y-2">
                      {runway.caveats.map((c, i) => (
                        <li key={i} className="text-sm text-muted-foreground flex gap-2">
                          <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{c}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </GlassDrawer>
  ) : null;

  // Short with no screens a week that could close it: the answer above has no
  // figure for that, so the runway card keeps its one sentence (the lag).
  const lagOnly = !!(answeredAbove && verdict?.tone === 'destructive' && verdict.detail && runway?.projection.requiredScreensPerWeek == null);

  const runwayHelp = (
    <>
      <p>Will the screening being done produce the hires needed? Pace, cohort yield, screen-to-hire lag and the candidates already past the screen, over the horizon. Offers out scores the offers already extended; this asks about the pipeline behind them.</p>
      <p className="mt-2">By recruiter lists everyone who owns an open req, has candidates in flight, or screened in the last {RUNWAY_PACE_WEEKS} full weeks. Screens/wk is each recruiter's median week{runway ? ` of the last ${runway.supply.windowWeeks}` : ''}; medians don't add up to the team pace.</p>
    </>
  );

  // Not measurable: one quiet line instead of a full panel of dashes. The
  // horizon picker means nothing without a pace, and the way to Capacity is
  // the Team capacity panel's, so neither is repeated here. The inputs and
  // the recruiters stay one tap away.
  if (runway && verdict && !measurable) {
    const reason = !runway.supply.available
      ? `no held screen interviews recorded in the last ${runway.supply.windowWeeks} weeks`
      : (runway.caveats[0] ?? 'the data cannot project it').replace(/^[A-Z](?![A-Z])/, c => c.toLowerCase()).replace(/\.$/, '');
    return (
      <section id="cc-runway" className="mt-6 scroll-mt-[calc(var(--filter-bar-h,0px)+2rem)] md:mt-8" data-testid="hiring-runway" aria-busy={computing}>
        <div className="glass-panel mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1" data-testid="runway-not-measurable">
          <Route className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <p className="min-w-0 flex-1 py-2 text-sm text-muted-foreground" data-testid="runway-headline">
            <span className="font-semibold text-foreground">Hiring runway</span>
            {' · '}not measurable: {reason}
          </p>
          <InfoTip side="top" content={<div className="text-xs">{runwayHelp}</div>}>
            <IconButton aria-label="About the hiring runway" className="-my-2">
              <HelpCircle className="h-4 w-4" aria-hidden="true" />
            </IconButton>
          </InfoTip>
          <Button variant="ghost" size="sm" icon={FileText} onClick={() => setShowWork(true)}>
            Show your work
          </Button>
        </div>
        <Disclosure
          summary="Inputs and recruiters · not measurable yet"
          variant="inline"
          size="sm"
          className="mb-4"
          id="runway-unmeasured"
        >
          <div className="glass-panel p-4 md:p-6 mb-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-y-2 -mx-3">
              {inputTiles}
            </div>
          </div>
          {recruiterTable}
        </Disclosure>
        {workDrawer}
      </section>
    );
  }

  return (
    <section id="cc-runway" className="mt-6 scroll-mt-[calc(var(--filter-bar-h,0px)+2rem)] md:mt-8" data-testid="hiring-runway" aria-busy={computing}>
      {/* Three forecasts live in this product. This one is named in its help
          so it is never read as the pending-offer forecast above it. */}
      <CommandCenterSectionHeader
        icon={Route}
        title="Hiring runway"
        helpLabel="About the hiring runway"
        help={runwayHelp}
        actions={(
          <>
            <Segmented
              ariaLabel="Horizon"
              size="sm"
              value={String(horizonWeeks) as `${RunwayHorizonWeeks}`}
              onChange={v => onHorizonChange(Number(v) as RunwayHorizonWeeks)}
              options={RUNWAY_HORIZON_OPTIONS.map(w => ({ value: String(w) as `${RunwayHorizonWeeks}`, label: `${w} wk` }))}
            />
            <Button variant="ghost" size="sm" icon={FileText} onClick={() => setShowWork(true)} disabled={!runway}>
              Show your work
            </Button>
          </>
        )}
      />

      {!runway || !verdict ? (
        <div className="glass-panel p-4 text-sm text-muted-foreground">
          {computing ? 'Measuring…' : 'No data loaded.'}
        </div>
      ) : (
        <>
          {/* The verdict leads: the one sentence, the bar that shows it, and
              the four measured inputs it rests on. With the answer at the top
              of the page (Command Center), the sentence, the horizon's
              openings and the screens that close the gap are said there, so
              this card starts at the bar. */}
          <div className="glass-panel p-4 md:p-6 mb-4">
            {answeredAbove ? (
              <>
                {/* The answer's figures carry the screens that close the gap; when
                    no screening can close it in time, this says why instead. */}
                {lagOnly && <p className="text-sm text-muted-foreground" data-testid="runway-headline">{verdict.detail}</p>}
                {record && <RunwayTrackRecordLine record={record} points={recordPoints} horizonWeeks={horizonWeeks} />}
              </>
            ) : (
              <div className="flex items-start gap-3">
                <span className="mt-0.5">{toneIcon}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    <Badge tone={verdict.tone === 'neutral' ? 'neutral' : verdict.tone}>{verdict.label}</Badge>
                    <span className="text-xs text-muted-foreground">Next {horizonWeeks} weeks · {runway.demand.openings} openings on {runway.demand.openReqs} open reqs</span>
                  </div>
                  <p className="text-lg md:text-xl font-medium text-foreground leading-snug tracking-tight" data-testid="runway-headline">{verdict.headline}</p>
                  {verdict.detail && <p className="text-sm text-muted-foreground mt-2">{verdict.detail}</p>}
                  {record && <RunwayTrackRecordLine record={record} points={recordPoints} horizonWeeks={horizonWeeks} />}
                </div>
              </div>
            )}

            {/* Expected vs needed: one bar, three facts */}
            {p && p.expectedHires !== null && (
              <div className={answeredAbove && !record && !lagOnly ? undefined : 'mt-5'}>
                <div className="relative h-3 rounded-full bg-muted overflow-hidden" role="img" aria-label={`${one(p.expectedHires)} expected hires against ${p.demand} openings`}>
                  <div className="absolute inset-y-0 left-0 bg-success/70" style={{ width: `${seg1}%` }} />
                  <div className="absolute inset-y-0 bg-info/70" style={{ left: `${seg1}%`, width: `${seg2}%` }} />
                  <div className="absolute inset-y-0 bg-muted-foreground/40" style={{ left: `${seg1 + seg2}%`, width: `${seg3}%` }} />
                  <div className="absolute inset-y-0 w-0.5 bg-foreground" style={{ left: `calc(${Math.min(100, demandX)}% - 1px)` }} aria-hidden="true" />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
                  {p.hiresInFlight !== null && <span className="inline-flex items-center gap-1.5"><span className="inline-block w-2 h-2 rounded-sm bg-success/70" aria-hidden="true" />{one(p.hiresInFlight)} already in flight</span>}
                  {p.hiresFromNewScreens !== null && <span className="inline-flex items-center gap-1.5"><span className="inline-block w-2 h-2 rounded-sm bg-info/70" aria-hidden="true" />{one(p.hiresFromNewScreens)} from new screens</span>}
                  {p.hiresWithoutScreens !== null && p.hiresWithoutScreens > 0 && <span className="inline-flex items-center gap-1.5"><span className="inline-block w-2 h-2 rounded-sm bg-muted-foreground/40" aria-hidden="true" />{one(p.hiresWithoutScreens)} with no screen on record</span>}
                  {p.gap !== null && p.gap > 0 && <span className="inline-flex items-center gap-1.5 text-foreground"><span className="inline-block w-2 h-2 rounded-sm border border-border bg-muted" aria-hidden="true" />{wholeHiresShort(p.gap)} short</span>}
                  <span className="inline-flex items-center gap-1.5"><span className="inline-block w-0.5 h-3 bg-foreground" aria-hidden="true" />{p.demand} openings{p.coverage !== null ? ` · ${pct(p.coverage)} covered` : ''}</span>
                </div>
                {(beyondNote || clearNote) && (
                  <p className="mt-1.5 text-xs text-muted-foreground">{[beyondNote, clearNote].filter(Boolean).join(' ')}</p>
                )}
                {runway.demand.openingsWithoutPipeline > 0 && (
                  <button
                    type="button"
                    onClick={openNoPipeline}
                    className="mt-1 inline-flex min-h-[44px] items-center gap-2 rounded-md text-left text-xs font-medium text-warning underline-offset-2 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    <span className="inline-block w-2 h-2 shrink-0 rounded-full bg-warning" aria-hidden="true" />
                    {runway.demand.openingsWithoutPipeline} {runway.demand.openingsWithoutPipeline === 1 ? 'opening' : 'openings'} on {runway.demand.reqsWithoutPipelineIds.length} open {runway.demand.reqsWithoutPipelineIds.length === 1 ? 'req has' : 'reqs have'} nobody past the screen
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </button>
                )}
                {/* Openings the count above may not really need: reqs that look done. */}
                {looksFinished && looksFinished.count > 0 && (
                  <button
                    type="button"
                    onClick={looksFinished.onOpen}
                    className="mt-1 ml-0 inline-flex min-h-[44px] items-center gap-2 rounded-md text-left text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50 md:ml-4"
                  >
                    <span className="inline-block w-2 h-2 shrink-0 rounded-full bg-muted-foreground/60" aria-hidden="true" />
                    {looksFinished.count} open {looksFinished.count === 1 ? 'req looks' : 'reqs look'} finished · close in Greenhouse
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            {/* The four measured inputs, one step below the verdict. When the
                runway cannot be projected they fold away with the recruiter
                table (below) behind one line, instead of eight dashes. */}
            {measurable && (
            <div className="mt-4 pt-3 border-t border-border/50 grid grid-cols-2 md:grid-cols-4 gap-y-2 -mx-3">
              {inputTiles}
            </div>
            )}
          </div>

          {measurable && (recruitersFolded && recruiterTable ? (
            <Disclosure summary={`By recruiter (${rows.length.toLocaleString()})`} variant="inline" size="sm" className="mb-4">
              {recruiterTable}
            </Disclosure>
          ) : recruiterTable)}

          {workDrawer}
        </>
      )}
    </section>
  );
}

/** Past forecasts at this horizon, replayed on past Mondays: the sentence, and every forecast beside the hires that landed. */
function RunwayTrackRecordLine({ record, points, horizonWeeks }: { record: RunwayHorizonRecord; points: RunwayTrackPoint[]; horizonWeeks: number }) {
  const fmt = (d: Date) => new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return (
    <Disclosure variant="inline" size="sm" className="mt-2" summary={<span className="text-xs text-muted-foreground">{runwayTrackRecordSentence(record, horizonWeeks)}</span>}>
      <ul className="mt-1 grid grid-cols-1 gap-x-6 gap-y-1 text-xs tabular-nums text-muted-foreground sm:grid-cols-2">
        {[...points].sort((a, b) => new Date(b.asOf).getTime() - new Date(a.asOf).getTime()).map(pt => (
          <li key={String(pt.asOf)} className="flex justify-between gap-3">
            <span>Forecast on {fmt(pt.asOf)}</span>
            <span><span className="text-foreground">{Math.round(pt.expected)}</span> due · <span className="text-foreground">{pt.actual}</span> hired</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">Each forecast is the runway replayed on the data as it stood that Monday, set against the hires that landed in the next {horizonWeeks} weeks.</p>
    </Disclosure>
  );
}
