// HM Overview Sub-component
// Extracted from HiringManagersTabV2.tsx

import React, { useState, useMemo } from 'react';
import { HIRING_MANAGERS_TILE_HELP } from './kpiTileHelp';
import { Users } from 'lucide-react';
import { AnimatedEntry } from './AnimatedEntry';
import { DataTableV2, type DataTableColumn } from './table';
import { TableSkeletonV2 } from './ChartSkeletonV2';
import { BadgeV2 } from './hmShared';
import { SectionHeaderV2 } from './SectionHeaderV2';
import { KPICardV2 } from './KPICardV2';
import { MobileKpiGrid } from './MobileKpiGrid';
import { MobileSection } from './MobileSection';
import { TinyLabel } from './HeadingsV2';
import { EmptyStateV2 } from './EmptyStateV2';
import { Button, InfoTip } from '../common/controls';
import { HIRING_MANAGERS_PANEL_HELP } from '../../help/pageHelp';
import type { HMRollup, HMPendingAction } from '../../types/hmTypes';
import { HMActionType } from '../../types/hmTypes';
import type { Candidate } from '../../types/entities';
import type { EvidenceSectionSpec } from '../../types/evidence';
import { NA, formatWaitDays } from './format';
import { HM_LATENCY_BANDS } from './hm-friction/hmFrictionBands';
import { useMask } from '../../contexts/DataMaskingContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useEvidence } from './evidence';
import { evidenceRowsForIds, evidenceRowsForRefs, evidenceSection } from '../../services/evidenceRows';
import { PENDING_ACTION_EVIDENCE, pendingActionSections } from './HMActionQueueV2';
import { EntityLink } from './common/EntityLink';
import type { HMEvidenceContext } from './HiringManagersTabV2';

/**
 * A number inside a leaderboard cell. The row itself picks the HM (the
 * Hiring managers filter), so the cell stops the click and opens its own rows.
 */
function CellButton({ label, onClick, className = '', children }: {
  label: string;
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={e => { e.stopPropagation(); onClick(); }}
      // Right-aligned in its table column, the figure's edge on the header's
      // (the negative margin gives back the hover padding). On a phone card
      // the value sits under its label, flush left like the card's others.
      className={`inline-flex items-center justify-start md:justify-end min-h-[44px] min-w-[44px] -my-2 -ml-1 md:ml-0 md:-mr-1 px-1 rounded-md hover:bg-muted/50 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${className}`}
    >
      {children}
    </button>
  );
}

/**
 * A count in the leaderboard: the number in the foreground, a zero stepped
 * back. No tint: nearly every manager has something pending, so a colour on
 * every non-zero count stopped meaning anything. The two time columns keep
 * theirs, because there it marks a wait over the target.
 */
function Count({ n }: { n: number }) {
  return <span className={n > 0 ? 'text-foreground' : 'text-muted-foreground'}>{n.toLocaleString()}</span>;
}

/** Rows per page of the leaderboard. */
const LEADERBOARD_PAGE_SIZE = 25;

/** The Speed & benchmarks "?" name, desktop and phone. It leaves out the title, which names the phone fold's own button. */
const SPEED_HELP_LABEL = 'What the speed figures show';

/** A number in the Speed & Benchmarks strip. */
function SpeedButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="text-left min-h-[44px] -mx-1 px-1 rounded-md hover:bg-muted/50 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      {children}
    </button>
  );
}

const inStageSince = (c: Candidate) => c.current_stage_entered_at ?? null;

interface HMOverviewV2Props {
  /** Every hiring manager in scope: the leaderboard lists them all, picked or not. */
  hmRollups: HMRollup[];
  /** Picks or unpicks a row: the parent writes the master Hiring managers filter. */
  onToggleHM: (hmUserId: string) => void;
  /** The Hiring managers filter. Ids with no row here (picked on another page) are kept, not shown. */
  selectedHmUserIds: Set<string>;
  onClearSelection: () => void;
  /**
   * False when an admin locked this member's Hiring managers filter: the
   * lock would overwrite a pick, so rows do not pick. Default true.
   */
  canPick?: boolean;
  /**
   * The metrics pass has not landed yet (hooks/useMetricsReadiness on the
   * parent). "No hiring managers found" is a claim about the data, so while
   * this is true the table pulses instead of making it.
   */
  computing?: boolean;
  /** Lets every tile, line and cell open the rows it was counted from. Built by HiringManagersTabV2. */
  evidence?: HMEvidenceContext;
}

/** "1 day" and "<1 day"; everything else is days. */
function dayUnit(value: number | string | null): string {
  const n = typeof value === 'string' ? (value === '<1' ? 0.5 : Number(value)) : value;
  return n !== null && Number.isFinite(n) && Math.round(n * 10) / 10 <= 1 ? 'day' : 'days';
}

/**
 * The Feedback wait's colour, from the HM friction page's own bands (hours):
 * within the fast band plain, within the slow band amber, longer red.
 */
export function feedbackWaitTone(medianDays: number): string {
  const hours = medianDays * 24;
  const band = HM_LATENCY_BANDS.feedback;
  return hours <= band.fast ? 'text-foreground' : hours <= band.slow ? 'text-warning font-medium' : 'text-destructive font-medium';
}

export const HMOverviewV2 = React.memo(function HMOverviewV2({
  hmRollups,
  onToggleHM,
  selectedHmUserIds,
  onClearSelection,
  canPick = true,
  computing = false,
  evidence
}: HMOverviewV2Props) {
  const { mask } = useMask();
  const { openEvidence } = useEvidence();
  // Phones show the leaderboard as cards: a tap changes the tiles above,
  // off-screen, so the card says it is selected and the page's floating bar
  // (HiringManagersTabV2) says who is shown and clears it.
  const isMobile = useIsMobile();
  const [sortField, setSortField] = useState<string>('pendingActionsCount');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(0);

  // Calculate summary stats
  const summary = useMemo(() => {
    const filteredHMs = selectedHmUserIds.size > 0
      ? hmRollups.filter(hm => selectedHmUserIds.has(hm.hmUserId))
      : hmRollups;

    return {
      totalHMs: filteredHMs.length,
      totalOpenReqs: filteredHMs.reduce((sum, hm) => sum + hm.totalOpenReqs, 0),
      totalPendingActions: filteredHMs.reduce((sum, hm) => sum + hm.pendingActionsCount, 0),
      totalActiveCandidates: filteredHMs.reduce((sum, hm) => sum + hm.totalActiveCandidates, 0),
      hmsWithRiskFlags: filteredHMs.filter(hm => hm.reqsWithRiskFlags > 0).length,
      isFiltered: selectedHmUserIds.size > 0
    };
  }, [hmRollups, selectedHmUserIds]);

  // Calculate median speeds
  const medianFeedbackSpeed = useMemo(() => {
    const targetHMs = selectedHmUserIds.size > 0
      ? hmRollups.filter(r => selectedHmUserIds.has(r.hmUserId))
      : hmRollups;
    // A median of 0 days (scorecards filed the same day) is the fastest wait, not a missing one.
    const validSpeeds = targetHMs
      .map(r => r.latencyMetrics.feedbackLatency.median)
      .filter((n): n is number => n !== null)
      .sort((a, b) => a - b);
    if (validSpeeds.length === 0) return null;
    const mid = Math.floor(validSpeeds.length / 2);
    return validSpeeds.length % 2 !== 0 ? validSpeeds[mid] : (validSpeeds[mid - 1] + validSpeeds[mid]) / 2;
  }, [hmRollups, selectedHmUserIds]);

  const medianReviewSpeed = useMemo(() => {
    const targetHMs = selectedHmUserIds.size > 0
      ? hmRollups.filter(r => selectedHmUserIds.has(r.hmUserId))
      : hmRollups;
    const validSpeeds = targetHMs
      .map(r => r.latencyMetrics.reviewLatency.median)
      .filter((n): n is number => n !== null)
      .sort((a, b) => a - b);
    if (validSpeeds.length === 0) return null;
    const mid = Math.floor(validSpeeds.length / 2);
    return validSpeeds.length % 2 !== 0 ? validSpeeds[mid] : (validSpeeds[mid - 1] + validSpeeds[mid]) / 2;
  }, [hmRollups, selectedHmUserIds]);

  // Sort HMs
  const sortedHMs = useMemo(() => {
    return [...hmRollups].sort((a, b) => {
      let aVal: string | number | null = 0;
      let bVal: string | number | null = 0;

      switch (sortField) {
        case 'hmName':
          aVal = a.hmName.toLowerCase();
          bVal = b.hmName.toLowerCase();
          break;
        case 'totalOpenReqs':
          aVal = a.totalOpenReqs;
          bVal = b.totalOpenReqs;
          break;
        case 'pendingActionsCount':
          aVal = a.pendingActionsCount;
          bVal = b.pendingActionsCount;
          break;
        case 'totalActiveCandidates':
          aVal = a.totalActiveCandidates;
          bVal = b.totalActiveCandidates;
          break;
        case 'feedbackDueCount':
          aVal = a.feedbackDueCount;
          bVal = b.feedbackDueCount;
          break;
        case 'reqsWithRiskFlags':
          aVal = a.reqsWithRiskFlags;
          bVal = b.reqsWithRiskFlags;
          break;
        case 'feedbackSpeed':
          aVal = a.latencyMetrics.feedbackLatency.median ?? null;
          bVal = b.latencyMetrics.feedbackLatency.median ?? null;
          break;
        case 'reviewSpeed':
          aVal = a.latencyMetrics.reviewLatency?.median ?? null;
          bVal = b.latencyMetrics.reviewLatency?.median ?? null;
          break;
      }

      // Unknown values (no median, no date) sort last in both directions.
      const aNull = aVal === null;
      const bNull = bVal === null;
      if (aNull !== bNull) return aNull ? 1 : -1;
      if (aNull && bNull) return 0;
      if (typeof aVal === 'string' && typeof bVal === 'string') {
        return sortDirection === 'asc' ? aVal.localeCompare(bVal) : bVal.localeCompare(aVal);
      }
      return sortDirection === 'asc' ? (aVal as number) - (bVal as number) : (bVal as number) - (aVal as number);
    });
  }, [hmRollups, sortField, sortDirection]);

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortDirection(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
    setPage(0);
  };

  // Pages of 25, as the scorecard and action queue page: one page scroll,
  // never past the end after a filter shrinks the list.
  const pageCount = Math.max(1, Math.ceil(sortedHMs.length / LEADERBOARD_PAGE_SIZE));
  const pageIndex = Math.min(page, pageCount - 1);
  const pageRows = useMemo(
    () => sortedHMs.slice(pageIndex * LEADERBOARD_PAGE_SIZE, (pageIndex + 1) * LEADERBOARD_PAGE_SIZE),
    [sortedHMs, pageIndex]
  );

  // ---- Evidence: the rows behind each number ----
  //
  // Every count and median here is a sum or median over per-HM rollups, and
  // each rollup carries the ids it counted (activeCandidateIds, pendingActions,
  // latency samples). The openers below only map those ids to rows; nothing
  // is re-derived. `scope` is the subject as the description names it — one
  // masked HM name for a cell, "all 12 hiring managers" for a tile.
  const targetHMs = useMemo(() => selectedHmUserIds.size > 0
    ? hmRollups.filter(r => selectedHmUserIds.has(r.hmUserId))
    : hmRollups, [hmRollups, selectedHmUserIds]);
  const tileScope = selectedHmUserIds.size > 0
    ? `the ${targetHMs.length} selected hiring manager${targetHMs.length === 1 ? '' : 's'}`
    : `all ${targetHMs.length} hiring manager${targetHMs.length === 1 ? '' : 's'}`;

  const ev = useMemo(() => {
    if (!evidence) return null;
    const { candidateById, lookup, rangeLabel, asOfLabel } = evidence;
    const activeRows = (hms: HMRollup[]) =>
      evidenceRowsForIds(hms.flatMap(h => h.activeCandidateIds), candidateById, lookup, inStageSince);
    const pendingSections = (actions: HMPendingAction[]): EvidenceSectionSpec[] => pendingActionSections(actions, candidateById, lookup);
    const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

    return {
      openReqs(hms: HMRollup[], scope: string) {
        const n = hms.reduce((sum, h) => sum + h.totalOpenReqs, 0);
        openEvidence({
          title: 'Open requisitions',
          description: `Active candidates on the ${plural(n, 'open requisition')} held by ${scope}, open in ${rangeLabel}.`,
          sections: [evidenceSection('open-reqs', 'Active candidates', activeRows(hms), 'In stage since', 'reqSummary')],
          note: 'A requisition with no active candidate is counted in the number but has no row here.',
        });
      },
      pendingActions(hms: HMRollup[], scope: string) {
        openEvidence({
          title: 'Pending actions',
          description: `Every action waiting on ${scope} as of ${asOfLabel}, with the date each wait started.`,
          sections: pendingSections(hms.flatMap(h => h.pendingActions)),
        });
      },
      feedbackDue(hms: HMRollup[], scope: string) {
        const meta = PENDING_ACTION_EVIDENCE[HMActionType.FEEDBACK_DUE];
        openEvidence({
          title: 'Feedback',
          description: `Interviews ${scope} has not submitted a scorecard for, as of ${asOfLabel}.`,
          sections: pendingSections(hms.flatMap(h => h.pendingActions.filter(a => a.actionType === HMActionType.FEEDBACK_DUE))),
          note: `One row per interview; a candidate interviewed twice appears twice. Dated by "${meta.dateHeader.toLowerCase()}".`,
        });
      },
      activeCandidates(hms: HMRollup[], scope: string) {
        openEvidence({
          title: 'Active candidates',
          description: `Candidates in an active stage on the open requisitions of ${scope}, as of ${asOfLabel}.`,
          sections: [evidenceSection('active', 'Active candidates', activeRows(hms), 'In stage since')],
        });
      },
      risk(hms: HMRollup[], scope: string) {
        const flagged = new Set(hms.flatMap(h => h.riskFlaggedReqIds));
        const ids = hms.flatMap(h => h.activeCandidateIds).filter(id => {
          const c = candidateById.get(id);
          return c ? flagged.has(c.req_id) : false;
        });
        openEvidence({
          title: 'Risk',
          description: `Active candidates on the ${plural(flagged.size, 'flagged requisition')} of ${scope}, as of ${asOfLabel}.`,
          sections: [evidenceSection('risk', 'Active candidates', evidenceRowsForIds(ids, candidateById, lookup, inStageSince), 'In stage since', 'reqSummary')],
          note: 'A flagged requisition with no active candidate is counted in the number but has no row here.',
        });
      },
      feedbackSpeed(hms: HMRollup[], scope: string, title: string, how: string) {
        openEvidence({
          title,
          description: `Every interview-to-scorecard wait measured for ${scope}, ${rangeLabel}. ${how}`,
          sections: [evidenceSection('feedback', 'Feedback waits',
            evidenceRowsForRefs(hms.flatMap(h => h.latencyMetrics.feedbackLatency.samples), candidateById, lookup), 'Feedback on')],
          note: 'Interviews still waiting for a scorecard are not in the median; see Feedback for those.',
        });
      },
      reviewSpeed(hms: HMRollup[], scope: string, title: string, how: string) {
        openEvidence({
          title,
          description: `Every stay in HM review that ended for ${scope}, ${rangeLabel}, dated by the move that ended it. ${how}`,
          sections: [evidenceSection('review', 'Review waits',
            evidenceRowsForRefs(hms.flatMap(h => h.latencyMetrics.reviewLatency.samples), candidateById, lookup), 'Moved on')],
          note: 'Candidates still in review are not in the median.',
        });
      },
    };
  }, [evidence, openEvidence]);

  const foldCard = (body: React.ReactNode) => (isMobile ? <div className="glass-panel p-4">{body}</div> : body);

  const MEDIAN_OF_MEDIANS = 'The number is the median of each hiring manager\u2019s own median over these waits.';
  const ONE_MEDIAN = 'The number is the median of these waits.';

  const columns = useMemo<DataTableColumn<HMRollup>[]>(() => [
    {
      key: 'hmName', header: 'Hiring manager', sortable: true,
      render: hm => {
        const name = mask(hm.hmName, 'name');
        return (
          <div className="max-w-[200px]">
            {isMobile && selectedHmUserIds.has(hm.hmUserId) ? (
              <div className="flex min-w-0 items-center gap-2">
                <div className="min-w-0 text-sm font-medium text-foreground truncate" title={name}><EntityLink kind="hm" id={hm.hmUserId} from="Hiring managers">{name}</EntityLink></div>
                <BadgeV2 variant="info">Selected</BadgeV2>
              </div>
            ) : (
            <div className="text-sm font-medium text-foreground truncate" title={name}><EntityLink kind="hm" id={hm.hmUserId} from="Hiring managers">{name}</EntityLink></div>
            )}
            {hm.team && !/^unknown$/i.test(hm.team) && <div className="text-xs text-muted-foreground truncate">{hm.team}</div>}
          </div>
        );
      },
    },
    {
      key: 'totalOpenReqs', header: 'Open', sortable: true, align: 'right', cellClass: 'tabular-nums',
      render: hm => (
        <CellButton label={`Open requisitions for ${mask(hm.hmName, 'name')}: ${hm.totalOpenReqs}`} onClick={() => ev?.openReqs([hm], mask(hm.hmName, 'name'))}>
          {hm.totalOpenReqs.toLocaleString()}
        </CellButton>
      ),
    },
    {
      key: 'totalActiveCandidates', header: 'Pipeline', sortable: true, align: 'right', cellClass: 'tabular-nums',
      render: hm => (
        <CellButton label={`Pipeline for ${mask(hm.hmName, 'name')}: ${hm.totalActiveCandidates}`} onClick={() => ev?.activeCandidates([hm], mask(hm.hmName, 'name'))}>
          {hm.totalActiveCandidates.toLocaleString()}
        </CellButton>
      ),
    },
    {
      key: 'pendingActionsCount', header: 'Actions', sortable: true, align: 'right', cellClass: 'tabular-nums',
      render: hm => (
        <CellButton label={`Pending actions for ${mask(hm.hmName, 'name')}: ${hm.pendingActionsCount}`} onClick={() => ev?.pendingActions([hm], mask(hm.hmName, 'name'))}>
          <Count n={hm.pendingActionsCount} />
        </CellButton>
      ),
    },
    {
      key: 'feedbackDueCount', header: 'Feedback', sortable: true, align: 'right', cellClass: 'tabular-nums',
      render: hm => (
        <CellButton label={`Feedback due for ${mask(hm.hmName, 'name')}: ${hm.feedbackDueCount}`} onClick={() => ev?.feedbackDue([hm], mask(hm.hmName, 'name'))}>
          <Count n={hm.feedbackDueCount} />
        </CellButton>
      ),
    },
    {
      key: 'reqsWithRiskFlags', header: 'Risk', sortable: true, align: 'right', cellClass: 'tabular-nums',
      render: hm => (
        <CellButton label={`Requisitions at risk for ${mask(hm.hmName, 'name')}: ${hm.reqsWithRiskFlags}`} onClick={() => ev?.risk([hm], mask(hm.hmName, 'name'))}>
          <Count n={hm.reqsWithRiskFlags} />
        </CellButton>
      ),
    },
    {
      key: 'feedbackSpeed', header: 'Feedback wait', sortable: true, align: 'right',
      title: 'Median days from interview to scorecard',
      render: hm => {
        const median = hm.latencyMetrics.feedbackLatency.median;
        return (
          <CellButton
            label={`Feedback wait for ${mask(hm.hmName, 'name')}: ${median !== null ? formatWaitDays(median) : NA}`}
            onClick={() => ev?.feedbackSpeed([hm], mask(hm.hmName, 'name'), 'Feedback wait', ONE_MEDIAN)}
          >
            {median !== null ? (
              <span className={`tabular-nums ${feedbackWaitTone(median)}`}>{formatWaitDays(median)}</span>
            ) : <span className="text-muted-foreground">{NA}</span>}
          </CellButton>
        );
      },
    },
    {
      key: 'reviewSpeed', header: 'Review time', sortable: true, align: 'right',
      title: 'Median days a candidate spends in HM review',
      render: hm => {
        const median = hm.latencyMetrics.reviewLatency.median;
        return (
          <CellButton
            label={`Review time for ${mask(hm.hmName, 'name')}: ${median !== null ? formatWaitDays(median) : NA}`}
            onClick={() => ev?.reviewSpeed([hm], mask(hm.hmName, 'name'), 'Review time', ONE_MEDIAN)}
          >
            {median !== null ? (
              <span className="tabular-nums text-foreground">{formatWaitDays(median)}</span>
            ) : <span className="text-muted-foreground">{NA}</span>}
          </CellButton>
        );
      },
    },
  ], [mask, ev, ONE_MEDIAN, isMobile, selectedHmUserIds]);

  return (
    <div className="space-y-4">
      {/* Filter Indicator. A phone says it once, in the page's floating bar:
          a banner dropping in here pushed the tiles down on every pick. */}
      {!isMobile && summary.isFiltered && (
        <AnimatedEntry animation="fade-in">
          <div className="glass-panel p-3 flex justify-between items-center" style={{ borderLeftWidth: '4px', borderLeftColor: 'hsl(var(--accent))' }}>
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-accent" />
              <span className="text-sm">
                {summary.totalHMs === 0
                  ? 'None of the selected hiring managers has a req in these filters and dates'
                  : <>Showing stats for <span className="font-semibold text-foreground">{summary.totalHMs}</span> selected HM{summary.totalHMs > 1 ? 's' : ''}</>}
              </span>
            </div>
            <Button variant="secondary" size="sm" onClick={onClearSelection}>
              Show all
            </Button>
          </div>
        </AnimatedEntry>
      )}

      {/* Summary KPI Cards */}
      <AnimatedEntry delay={0}>
        <MobileKpiGrid mobileVisible={4} desktopCols="md:grid-cols-4 md:gap-3">
          <KPICardV2
            label="Hiring managers"
            helpText={HIRING_MANAGERS_TILE_HELP.hiringManagers}
            value={summary.totalHMs.toLocaleString()}
            subtitle={summary.isFiltered ? 'Selected' : 'With a req in range'}
            noEvidence="A count of the hiring managers who hold a requisition in the window. It counts people, not candidates; each manager's rows open from the leaderboard below."
          />
          <KPICardV2
            label="Open requisitions"
            helpText={HIRING_MANAGERS_TILE_HELP.openRequisitions}
            value={summary.totalOpenReqs.toLocaleString()}
            subtitle="Open today, opened by the range end"
            onClick={() => ev?.openReqs(targetHMs, tileScope)}
          />
          <KPICardV2
            label="Pending actions"
            helpText={HIRING_MANAGERS_TILE_HELP.pendingActions}
            value={summary.totalPendingActions.toLocaleString()}
            subtitle="Overdue, on open reqs"
            onClick={() => ev?.pendingActions(targetHMs, tileScope)}
          />
          <KPICardV2
            label="Active candidates"
            helpText={HIRING_MANAGERS_TILE_HELP.activeCandidates}
            value={summary.totalActiveCandidates.toLocaleString()}
            onClick={() => ev?.activeCandidates(targetHMs, tileScope)}
          />
        </MobileKpiGrid>
      </AnimatedEntry>

      {/* Speed & Benchmarks. On a phone the fold is a bare row, as on
          Overview and Offers, and what it opens is the card. */}
      <AnimatedEntry delay={80}>
        <div className={isMobile ? 'min-w-0' : 'glass-panel p-4'}>
          <div className="hidden md:block">
            <SectionHeaderV2 title="Speed & benchmarks" help={HIRING_MANAGERS_PANEL_HELP.speed} helpLabel={SPEED_HELP_LABEL} />
          </div>
          <MobileSection
            id="hm-speed-benchmarks"
            title="Speed & benchmarks"
            headerExtra={<InfoTip content={<div className="text-xs">{HIRING_MANAGERS_PANEL_HELP.speed}</div>} label={SPEED_HELP_LABEL} />}
            summary={medianFeedbackSpeed !== null
              ? `${Math.round(medianFeedbackSpeed * 10) / 10}d median`
              : 'no data'}
          >
          {foldCard(
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-0 md:divide-x md:divide-border/50">
            <div className="md:pr-6">
              <SpeedButton
                label={`Median feedback wait: ${medianFeedbackSpeed !== null ? `${Math.round(medianFeedbackSpeed * 10) / 10} days` : NA}`}
                onClick={() => ev?.feedbackSpeed(targetHMs, tileScope, 'Median feedback wait', MEDIAN_OF_MEDIANS)}
              >
                <TinyLabel className="mb-1">Median feedback wait</TinyLabel>
                <div className="tabular-nums text-2xl font-semibold text-foreground">
                  {medianFeedbackSpeed !== null ? `${Math.round(medianFeedbackSpeed * 10) / 10}` : NA}
                  {medianFeedbackSpeed !== null && <span className="text-sm font-normal text-muted-foreground ml-1">{dayUnit(medianFeedbackSpeed)}</span>}
                </div>
              </SpeedButton>
            </div>
            <div className="md:pl-6">
              <SpeedButton
                label={`Median review time: ${medianReviewSpeed !== null ? `${Math.round(medianReviewSpeed * 10) / 10} days` : NA}`}
                onClick={() => ev?.reviewSpeed(targetHMs, tileScope, 'Median review time', MEDIAN_OF_MEDIANS)}
              >
                <TinyLabel className="mb-1">Median review time</TinyLabel>
                <div className="tabular-nums text-2xl font-semibold text-foreground">
                  {medianReviewSpeed !== null ? `${Math.round(medianReviewSpeed * 10) / 10}` : NA}
                  {medianReviewSpeed !== null && <span className="text-sm font-normal text-muted-foreground ml-1">{dayUnit(medianReviewSpeed)}</span>}
                </div>
              </SpeedButton>
            </div>
          </div>
          )}
          </MobileSection>
        </div>
      </AnimatedEntry>

      {/* HM Leaderboard Table */}
      <AnimatedEntry delay={160}>
      <div className="glass-panel overflow-hidden">
        <div className="px-4 pt-4">
          {/* How a pick works (the Hiring managers filter), in the page help's
              words; with the filter locked, a row picks nothing. */}
          <SectionHeaderV2
            title="Hiring manager leaderboard"
            help={canPick
              ? `${HIRING_MANAGERS_PANEL_HELP.leaderboardPick} ${HIRING_MANAGERS_PANEL_HELP.leaderboardRows}`
              : HIRING_MANAGERS_PANEL_HELP.leaderboardRows}
            badge={summary.isFiltered ? (
              <BadgeV2 variant="info">{summary.totalHMs.toLocaleString()} selected</BadgeV2>
            ) : undefined}
            actions={!isMobile && summary.isFiltered ? (
              <Button variant="secondary" size="sm" onClick={onClearSelection}>
                Clear selection
              </Button>
            ) : undefined}
          />
        </div>
        <DataTableV2
          columns={columns}
          data={pageRows}
          keyExtractor={hm => hm.hmUserId}
          // The row click is the pick (the Hiring managers filter); its name
          // says whether it is on. Every manager in scope stays listed, so a
          // second pick is always one click away.
          rowLabel={hm => `${mask(hm.hmName, 'name')}${selectedHmUserIds.has(hm.hmUserId) ? ', selected' : ''}`}
          sortColumn={sortField}
          sortDirection={sortDirection}
          onSort={handleSort}
          onRowClick={canPick ? hm => onToggleHM(hm.hmUserId) : undefined}
          // Clicking a row selects it (the tint marks it); a check box column
          // only repeated that click.
          selectedKeys={canPick ? selectedHmUserIds : undefined}
          fixedLayout={false}
          // Four labelled counts in two rows; a bare number in the badge slot
          // would not say what it counts.
          mobileCards={{
            titleKey: 'hmName',
            primaryKeys: ['totalOpenReqs', 'totalActiveCandidates', 'pendingActionsCount', 'feedbackDueCount'],
          }}
          minWidth="900px"
          caption="Hiring managers with their open reqs, pipeline, pending actions and speed"
          emptyState={computing ? (
            <TableSkeletonV2 rows={6} />
          ) : (
            <EmptyStateV2
              size="sm"
              className="py-0"
              title="No hiring managers found"
              description="Clear a filter or widen the date range to see hiring managers here."
            />
          )}
          pagination={{ page: pageIndex, pageSize: LEADERBOARD_PAGE_SIZE, totalItems: sortedHMs.length, onPageChange: setPage }}
        />
      </div>
      </AnimatedEntry>
    </div>
  );
});
