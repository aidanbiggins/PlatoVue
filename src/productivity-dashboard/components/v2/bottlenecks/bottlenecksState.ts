// bottlenecksState.ts
// One rule for which of the Bottlenecks page's three states renders, so the
// coverage banner and the empty states can never contradict each other.

import type { SnapshotCoverage } from '../../../types/slaTypes';
import type { CoverageSource } from './CoverageBannerV2';

/**
 * - `tracked`: coverage is sufficient and at least one stay was timed, so the
 *   stages, owners and breaches render under the green coverage banner.
 * - `untimed`: coverage is sufficient but nothing could be timed in this
 *   range. The page says that, in place of a banner that says tracking works
 *   over a warning that it does not.
 * - `blocked`: coverage is not sufficient; the page says what it needs.
 */
export type BottlenecksView = 'tracked' | 'untimed' | 'blocked';

export function bottlenecksView(isSufficient: boolean, hasSummary: boolean): BottlenecksView {
  if (!isSufficient) return 'blocked';
  return hasSummary ? 'tracked' : 'untimed';
}

/**
 * Whether the demo-only "Generate snapshots" button is offered. Generating
 * a run of snapshots is for demo data with none; once a run exists and
 * coverage already passed, regenerating cannot change the outcome, so the
 * button is not offered on the untimed state.
 */
export function canOfferDemoSnapshots(args: {
  isDemo: boolean;
  hasCandidates: boolean;
  hasSnapshotData: boolean;
  view: BottlenecksView;
}): boolean {
  if (!args.isDemo || !args.hasCandidates) return false;
  if (args.view === 'untimed' && args.hasSnapshotData) return false;
  return true;
}

/**
 * The untimed state's description: the coverage facts the banner would have
 * shown, then what to try, with no guessed cause. That no stay could be timed
 * is the state's title, so it is not said again. When the page shows the
 * stage-entry count as a button that
 * opens the candidates (`countIsButton`), the sentence leaves the share to
 * that button rather than printing a second number with no rows behind it.
 */
export function untimedDescription(coverage: SnapshotCoverage, source: CoverageSource, countIsButton = false): string {
  const pct = coverage.coverage_percent.toFixed(0);
  const eventSpan = `${coverage.event_count.toLocaleString()} stage events over ${coverage.day_span} days`;
  const facts = source === 'snapshots'
    ? `${pct}% of days have a snapshot (${coverage.snapshot_count.toLocaleString()} snapshots over ${coverage.day_span} days).`
    : countIsButton
      ? `Stage events on file: ${eventSpan}.`
      : `${pct}% of active candidates have a stage-entry event for their current stage (${eventSpan}).`;
  return `${facts} Widen the date range or clear a filter.`;
}
