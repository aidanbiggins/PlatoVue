/**
 * The Overview's Recruiter leaderboard: its columns, page size, activity
 * column names, and the Unattributed row's rule and reason.
 */
import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { useMask } from '../../../contexts/DataMaskingContext';
import type { RecruiterSummary } from '../../../types';
import { UNATTRIBUTED_RECRUITER_ID } from '../../../services/metricsEngine';
import type { BespokeTableColumn } from '../../common/BespokeTable';
import { acceptRatePoints } from '../../common/qualityHelpContent';
import { InAppLink } from '../common/InAppLink';
import { NA } from '../format';
import { usePersonLine } from '../common/personLine';

// The residual leaderboard row carries outcomes only — it is nobody's
// workload, so its load, volume and aging cells are unknown, not zero.
export const isUnattributed = (r: RecruiterSummary) => r.recruiterId === UNATTRIBUTED_RECRUITER_ID;

// Why an outcome has no recruiter row of its own. Keeps the leaderboard's sum
// to the KPI explainable instead of looking like a rounding error.
export const UNATTRIBUTED_EXPLAINER =
  'Outcomes credited to someone who owns no requisition — a referring employee or a hiring manager, for example — or to a departed or unknown recruiter.';

// The leaderboard's page: the leaders at a glance, the rest a page away.
// Who is on it (collectRecruiterRowIds + isOnRecruiterBoard) is in the page's help.
export const LEADERBOARD_PAGE_SIZE = 10;

// The leaderboard's activity columns (the Productivity page's numbers): a
// column header and the noun the reason strings use.
export const ACTIVITY_COLUMN_LABEL: Record<'outreach' | 'screens' | 'submittals', string> = {
  outreach: 'Outreach',
  screens: 'Screens',
  submittals: 'HM screens',
};

// Leaderboard table columns (static — hoisted out of JSX). The ranking
// column leads, then outcomes, workload and activity. Widths fit each
// header on one line; the name column stays pinned while the numbers
// scroll on a screen too narrow for all twelve.
/** The recruiter's name in the leaderboard, marked for the reporting-line card (a column render is not a component, so the hook lives here). */
function RecruiterName({ id, children }: { id: string; children: ReactNode }) {
  return <span className="min-w-0 truncate" {...usePersonLine(id)}>{children}</span>;
}

export function leaderboardColumnsFor(
  mask: ReturnType<typeof useMask>['mask'],
  renderActivityCount: (r: RecruiterSummary, column: 'outreach' | 'screens' | 'submittals') => ReactNode,
  onSelectRecruiter: (recruiterId: string) => void,
  isMobile: boolean,
): BespokeTableColumn<RecruiterSummary>[] {
  return [
    {
      key: 'recruiterName',
      header: 'Recruiter',
      width: '200px',
      headerClass: 'sticky left-0 z-20 bg-card border-r border-border',
      cellClass: 'sticky left-0 z-10 bg-card border-r border-border',
      render: (r) => {
        // The Unattributed row is a bucket, not a person — it is never masked.
        const name = isUnattributed(r) ? r.recruiterName : mask(r.recruiterName, 'name');
        return (
          <div className="min-w-0">
            {isUnattributed(r) ? (
              <div className="text-sm font-medium text-foreground truncate" title={UNATTRIBUTED_EXPLAINER}>
                {name}
              </div>
            ) : (
              // The name reads as the link it is: the row opens this recruiter
              // on the Recruiter page, and the link says so to a screen reader
              // where the row's own label is just the name.
              <InAppLink
                className="max-w-full text-sm font-medium"
                title={name}
                aria-label={`Open ${name} on the Recruiter page`}
                onClick={(e) => { e.stopPropagation(); onSelectRecruiter(r.recruiterId); }}
              >
                {/* min-w-0: a flex item will not shrink below its text
                    without it, and the name would spill out of the column. */}
                <RecruiterName id={r.recruiterId}>{name}</RecruiterName>
              </InAppLink>
            )}
            {r.team && <div className="text-xs text-muted-foreground truncate">{r.team}</div>}
          </div>
        );
      }
    },
    {
      key: 'productivity',
      // The index, not the Productivity page's activity counts beside it.
      header: 'Weighted output per req',
      align: 'right',
      sortable: true,
      width: '136px',
      cellClass: 'tabular-nums',
      render: (r) => isUnattributed(r)
        ? <span className="text-muted-foreground">—</span>
        : <span className="text-sm font-medium text-foreground">{r.productivityIndex.toFixed(2)}</span>
    },
    { key: 'hires', header: 'Hires', align: 'right', sortable: true, width: '76px', cellClass: 'tabular-nums', render: (r) => r.outcomes.hires.toLocaleString() },
    { key: 'weighted', header: 'Weighted hires', align: 'right', sortable: true, width: '124px', cellClass: 'tabular-nums', render: (r) => r.weighted.weightedHires.toFixed(1) },
    { key: 'offers', header: 'Offers', align: 'right', sortable: true, width: '80px', cellClass: 'tabular-nums', render: (r) => r.outcomes.offersExtended.toLocaleString() },
    // No rate until an offer is decided: a recruiter with offers out and no
    // answer yet reads "—", and the dash says why.
    { key: 'accept', header: 'Offer accept rate', align: 'right', sortable: true, width: '136px', cellClass: 'tabular-nums', render: (r) => r.outcomes.offerAcceptanceRate !== null ? `${acceptRatePoints(r.outcomes.offerAcceptanceRate)}%` : <span title="No decided offers in this window">{NA}</span> },
    { key: 'openReqs', header: 'Open reqs', align: 'right', sortable: true, width: '96px', cellClass: 'tabular-nums', render: (r) => isUnattributed(r) ? <span className="text-muted-foreground">—</span> : r.aging.openReqCount.toLocaleString() },
    {
      key: 'stalled',
      header: 'Stalled reqs',
      align: 'right',
      sortable: true,
      width: '108px',
      cellClass: 'tabular-nums',
      // A plain count like its neighbours; amber only when there is one to chase.
      render: (r) => isUnattributed(r)
        ? <span className="text-muted-foreground">—</span>
        : <span className={r.aging.stalledReqs.count > 0 ? 'font-medium text-warning' : 'text-muted-foreground'}>{r.aging.stalledReqs.count.toLocaleString()}</span>
    },
    // Outreach, Screens and HM screens are the Productivity page's numbers:
    // Juicebox outreach over complete weeks, held screens credited to whoever
    // sat them, held HM screens credited to the recruiter. "—" when unknown
    // (Juicebox not connected, no interview records, no Productivity row).
    { key: 'outreach', header: 'Outreach', align: 'right', sortable: true, width: '92px', cellClass: 'text-muted-foreground', render: (r) => renderActivityCount(r, 'outreach') },
    { key: 'screens', header: 'Screens', align: 'right', sortable: true, width: '84px', cellClass: 'text-muted-foreground', render: (r) => renderActivityCount(r, 'screens') },
    // Share of judged screens whose candidate reached HM Screen or beyond.
    // Screens younger than the maturity window are pending, never misses;
    // "—" until at least one has matured.
    {
      key: 'screenYield',
      header: 'Screen yield',
      align: 'right',
      sortable: true,
      width: '108px',
      render: (r) => {
        const y = isUnattributed(r) ? null : r.executionVolume.screenYield;
        if (!y || y.advanceRate === null) {
          // Why there is no rate, in the Recruiter page's words
          // (screenYieldSubtitle): never a bare dash.
          const reason = isUnattributed(r) ? UNATTRIBUTED_EXPLAINER
            : !y ? 'Not measured for this view'
            : y.screens === 0 ? 'No screen interviews recorded in this window'
            : y.maturityDays === null ? `${y.screens.toLocaleString()} ${y.screens === 1 ? 'screen' : 'screens'}; no screen-to-submittal time to judge ${y.screens === 1 ? 'it' : 'them'} by`
            : `${y.pending} screens too recent to judge`;
          return <span className="text-muted-foreground" title={reason}>—</span>;
        }
        const pct = Math.round(y.advanceRate * 100);
        const title = `${y.advanced} of ${y.matured} judged screens advanced to HM Screen or beyond` +
          (y.pending > 0 ? ` · ${y.pending} pending` : '') +
          (y.maturityDays !== null ? ` · judged after ${y.maturityDays} days` : '');
        return <span className="text-muted-foreground tabular-nums" title={title}>{pct}%</span>;
      },
    },
    { key: 'submittals', header: 'HM screens', align: 'right', sortable: true, width: '104px', cellClass: 'text-muted-foreground', render: (r) => renderActivityCount(r, 'submittals') },
    // The row opens the Recruiter page; the chevron says so on the desktop
    // table as the phone card's chevron already does. Hidden on a phone, where
    // the card would otherwise list it as an empty "All metrics" line.
    {
      key: 'open',
      header: '',
      width: '40px',
      align: 'right',
      hidden: isMobile,
      render: (r) => isUnattributed(r)
        ? null
        : <ChevronRight className="inline-block h-4 w-4 text-muted-foreground" aria-hidden="true" />,
    },
  ];
}
