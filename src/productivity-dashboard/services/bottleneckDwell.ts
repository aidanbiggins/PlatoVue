/**
 * The one rule for which stays the bottleneck numbers time: the Bottlenecks
 * page, Ask PlatoVue's fact pack and the Explain drawer all read it.
 */
import type { DataSnapshot, SnapshotEvent } from '../types/snapshotTypes';
import type { Candidate, Event, Requisition, User } from '../types/entities';
import type { StageMappingConfig } from '../types/config';
import type { BottleneckSummary, SlaPolicy, SnapshotCoverage, StageDwellMetric } from '../types/slaTypes';
import {
  checkCoverageSufficiency,
  checkEventCoverageSufficiency,
  computeStageDwellMetrics,
  computeStageDwellMetricsFromEvents,
  summarizeDwellMetrics,
} from './slaAttributionService';

/** Where the bottleneck numbers came from, and what they are. */
export interface BottleneckDwell {
  /** The coverage the numbers stand on (the snapshots' or the event stream's). */
  coverage: SnapshotCoverage;
  source: 'snapshots' | 'events';
  /** Every timed stay; empty when the coverage is not sufficient. */
  dwell: StageDwellMetric[];
  /** Null when the coverage is not sufficient or no stay was timed. */
  summary: BottleneckSummary | null;
}

/**
 * The one rule for which stays the bottleneck numbers time (Bottlenecks page,
 * Ask PlatoVue, Explain). Snapshots first, by their cadence, dwell from their
 * diffs; when there are none, or they time no stay in the range while the
 * event stream covers it, the event stream (any event that records a stage).
 * An ATS-integrated org has no snapshots, so Ask and Explain used to answer
 * "unavailable" here while the page showed the event-stream numbers.
 *
 * `candidates` and `reqIds` are the scope (the visible reqs and their
 * candidates); `events` may be the whole store.
 */
export function measureBottleneckDwell(input: {
  snapshots: DataSnapshot[];
  snapshotEvents: SnapshotEvent[];
  events: Event[];
  candidates: Candidate[];
  reqIds: Set<string>;
  stageMapping: StageMappingConfig;
  requisitionMap: Map<string, Requisition>;
  userMap: Map<string, User>;
  slaPolicies: SlaPolicy[];
  asOfDate: Date;
  dateRange: { start: Date; end: Date };
}): BottleneckDwell {
  const { snapshots, snapshotEvents, events, candidates, reqIds, stageMapping, requisitionMap, userMap, slaPolicies, asOfDate, dateRange } = input;
  const hasSnapshotData = snapshots.length > 0 && snapshotEvents.length > 0;
  const snapshotCoverage = hasSnapshotData ? checkCoverageSufficiency(snapshots, dateRange) : null;
  const eventCoverage = checkEventCoverageSufficiency(candidates, events, stageMapping, reqIds);
  const snapshotDwell = snapshotCoverage?.is_sufficient
    ? computeStageDwellMetrics(snapshotEvents, requisitionMap, userMap, slaPolicies, asOfDate)
    : [];
  const usingSnapshots = hasSnapshotData && (snapshotDwell.length > 0 || !eventCoverage.is_sufficient);
  const coverage: SnapshotCoverage = usingSnapshots && snapshotCoverage ? snapshotCoverage : eventCoverage;
  const dwell = !coverage.is_sufficient
    ? []
    : usingSnapshots
      ? snapshotDwell
      : computeStageDwellMetricsFromEvents(events, candidates, stageMapping, requisitionMap, userMap, slaPolicies, asOfDate, dateRange);
  const summary = coverage.is_sufficient && dwell.length > 0
    ? summarizeDwellMetrics(dwell, requisitionMap, userMap, dateRange, coverage, slaPolicies, asOfDate)
    : null;
  return { coverage, source: usingSnapshots ? 'snapshots' : 'events', dwell, summary };
}
