// services/slaAttributionService.ts
// SLA Attribution V1 - Core computation service for SLA tracking and bottleneck analysis

import { SnapshotEvent, DataSnapshot } from '../types/snapshotTypes';
import { Candidate, CandidateDisposition, CanonicalStage, Event, Requisition, User } from '../types/entities';
import { StageMappingConfig } from '../types/config';
import { groupStageEntries, stageEnteredBy, StageEntry } from './enrichment/stageEntry';
import { normalizeStage } from './stageNormalization';
import { calendarDays } from '../../shared/calendarDays';
import {
  SlaPolicy,
  SlaOwnerType,
  AttributionConfidence,
  StageDwellMetric,
  StageBottleneck,
  OwnerBreachSummary,
  ReqBreachSummary,
  DwellRecordRef,
  SnapshotCoverage,
  BottleneckSummary,
  AttributionResult,
  StageDwellPeriod,
  DwellPeriodWithRegressions,
  DEFAULT_SLA_POLICIES,
  STAGE_OWNER_MAP,
  SLA_THRESHOLDS,
  isTerminalStage,
} from '../types/slaTypes';

// ============================================
// COVERAGE GATING
// ============================================

/**
 * Check if snapshot coverage is sufficient for SLA tracking
 */
export function checkCoverageSufficiency(
  snapshots: DataSnapshot[],
  dateRange: { start: Date; end: Date }
): SnapshotCoverage {
  if (snapshots.length === 0) {
    return {
      snapshot_count: 0,
      event_count: 0,
      oldest_snapshot: null,
      newest_snapshot: null,
      day_span: 0,
      avg_gap_days: 0,
      coverage_percent: 0,
      is_sufficient: false,
      insufficiency_reasons: ['No snapshots found in date range'],
    };
  }

  const sorted = [...snapshots].sort(
    (a, b) => a.snapshot_date.getTime() - b.snapshot_date.getTime()
  );

  const oldest = sorted[0].snapshot_date;
  const newest = sorted[sorted.length - 1].snapshot_date;
  // Snapshot dates are calendar days, so the span is counted on the calendar.
  // Elapsed hours / 24 rounded up read 11 for snapshots ten days apart across
  // the night the clocks go back (a 25-hour day), and the gap and coverage
  // gates below moved with it.
  const daySpan = calendarDays(newest, oldest);

  // Average gap: the calendar gaps between consecutive snapshots add up to the span.
  const avgGapDays = sorted.length > 1 ? daySpan / (sorted.length - 1) : 0;

  // Calculate coverage percent (snapshots / day span)
  const coveragePercent = daySpan > 0 ? (snapshots.length / daySpan) * 100 : 0;

  // Total events generated
  const eventCount = snapshots.reduce((sum, s) => sum + (s.events_generated ?? 0), 0);

  // Check sufficiency
  const reasons: string[] = [];

  if (snapshots.length < SLA_THRESHOLDS.MIN_SNAPSHOTS_FOR_DWELL) {
    reasons.push(
      `Need at least ${SLA_THRESHOLDS.MIN_SNAPSHOTS_FOR_DWELL} snapshots, have ${snapshots.length}`
    );
  }

  if (daySpan < SLA_THRESHOLDS.MIN_DAYS_SPAN_FOR_SLA) {
    reasons.push(
      `Need at least ${SLA_THRESHOLDS.MIN_DAYS_SPAN_FOR_SLA} days of data, have ${daySpan}`
    );
  }

  if (avgGapDays > SLA_THRESHOLDS.MAX_SNAPSHOT_GAP_DAYS && sorted.length > 1) {
    reasons.push(
      `Average gap between snapshots is ${avgGapDays.toFixed(1)} days, should be <${SLA_THRESHOLDS.MAX_SNAPSHOT_GAP_DAYS}`
    );
  }

  if (coveragePercent < SLA_THRESHOLDS.MIN_COVERAGE_PERCENT && daySpan > 0) {
    reasons.push(
      `Coverage is ${coveragePercent.toFixed(0)}%, should be >${SLA_THRESHOLDS.MIN_COVERAGE_PERCENT}%`
    );
  }

  return {
    snapshot_count: snapshots.length,
    event_count: eventCount,
    oldest_snapshot: oldest,
    newest_snapshot: newest,
    day_span: daySpan,
    avg_gap_days: avgGapDays,
    coverage_percent: coveragePercent,
    is_sufficient: reasons.length === 0,
    insufficiency_reasons: reasons,
  };
}

// ============================================
// EVENT-DERIVED DWELL (no snapshots)
// ============================================

/**
 * Coverage for the event-derived path. ATS tenants have no snapshots at all
 * (snapshot diffing only runs on repeated CSV uploads), so snapshot cadence
 * cannot gate them. What matters instead is whether the event stream records
 * the stage each open candidate is sitting in: without an entry event we do
 * not know when the stay started, and dwell cannot be measured.
 */
export interface EventCoverage extends SnapshotCoverage {
  source: 'events';
  /** Candidates still in a non-terminal stage inside the visible reqs. */
  active_candidates: number;
  /** How many of those have an entry event for the stage they are sitting in. */
  candidates_with_stage_entry: number;
  /** The rows behind the two counts above. */
  active_candidate_ids: string[];
  candidate_ids_with_stage_entry: string[];
}

/** A candidate whose stay in the current stage is still running. */
function isOpenCandidate(c: Candidate, mapping: StageMappingConfig): boolean {
  if (c.disposition !== CandidateDisposition.Active) return false;
  const stage = c.current_stage ? normalizeStage(c.current_stage, mapping) : null;
  return stage !== null && !isTerminalStage(stage);
}

/**
 * A requisition is in scope for a window when it was open at any point inside
 * it — not only when it opened inside it. Mirrors the overlap rule used on the
 * Data Health tab. A req with no opened date has an unknown age and is kept
 * (data truth: unknown is not "outside the window").
 */
export function reqOpenDuringWindow(
  req: Pick<Requisition, 'opened_at' | 'closed_at'>,
  range: { start?: Date | null; end?: Date | null }
): boolean {
  const openedAt = req.opened_at ?? null;
  if (!openedAt) return true;
  if (range.end && openedAt > range.end) return false;
  if (range.start && req.closed_at && req.closed_at < range.start) return false;
  return true;
}

/**
 * Event-stream coverage: the share of open candidates whose current stage has
 * an entry event. Replaces snapshot cadence for ATS tenants.
 */
export function checkEventCoverageSufficiency(
  candidates: Candidate[],
  events: Event[],
  stageMapping: StageMappingConfig,
  reqIds?: Set<string>
): EventCoverage {
  let entryEventCount = 0;
  let oldest: Date | null = null;
  let newest: Date | null = null;
  const stagesByCandidate = new Map<string, Set<CanonicalStage>>();

  for (const event of events) {
    if (!event.candidate_id) continue;
    if (reqIds && !reqIds.has(event.req_id)) continue;
    const stage = stageEnteredBy(event, stageMapping);
    if (!stage) continue;
    entryEventCount += 1;
    if (!oldest || event.event_at < oldest) oldest = event.event_at;
    if (!newest || event.event_at > newest) newest = event.event_at;
    const seen = stagesByCandidate.get(event.candidate_id);
    if (seen) seen.add(stage);
    else stagesByCandidate.set(event.candidate_id, new Set([stage]));
  }

  let activeCandidates = 0;
  let withStageEntry = 0;
  const activeCandidateIds: string[] = [];
  const candidateIdsWithStageEntry: string[] = [];
  for (const candidate of candidates) {
    if (reqIds && !reqIds.has(candidate.req_id)) continue;
    if (!isOpenCandidate(candidate, stageMapping)) continue;
    activeCandidates += 1;
    activeCandidateIds.push(candidate.candidate_id);
    const currentStage = normalizeStage(candidate.current_stage, stageMapping);
    if (currentStage && stagesByCandidate.get(candidate.candidate_id)?.has(currentStage)) {
      withStageEntry += 1;
      candidateIdsWithStageEntry.push(candidate.candidate_id);
    }
  }

  const daySpan =
    oldest && newest
      ? calendarDays(newest, oldest)
      : 0;
  const coveragePercent = activeCandidates > 0 ? (withStageEntry / activeCandidates) * 100 : 0;

  const reasons: string[] = [];
  if (entryEventCount === 0) {
    reasons.push('No stage-entry events found for the selected requisitions');
  } else if (activeCandidates === 0) {
    reasons.push('No candidates are currently in a non-terminal stage');
  } else if (coveragePercent < SLA_THRESHOLDS.MIN_COVERAGE_PERCENT) {
    reasons.push(
      `Only ${coveragePercent.toFixed(0)}% of active candidates have an entry event for their current stage, should be >${SLA_THRESHOLDS.MIN_COVERAGE_PERCENT}%`
    );
  }

  return {
    source: 'events',
    snapshot_count: 0,
    event_count: entryEventCount,
    oldest_snapshot: oldest,
    newest_snapshot: newest,
    day_span: daySpan,
    avg_gap_days: 0,
    coverage_percent: coveragePercent,
    is_sufficient: reasons.length === 0,
    insufficiency_reasons: reasons,
    active_candidates: activeCandidates,
    candidates_with_stage_entry: withStageEntry,
    active_candidate_ids: activeCandidateIds,
    candidate_ids_with_stage_entry: candidateIdsWithStageEntry,
  };
}

/**
 * Stage dwell metrics derived from the event stream, for tenants with no
 * snapshots. Stage entry comes from any event carrying a `to_stage` (ATS pulls
 * record interviews, offers, hires and rejections as their own event types), so
 * this uses the shared `groupStageEntries` rule.
 *
 * One dwell period per stage stay: entry to the next entry into a different
 * stage. The last stay stays open (measured to `asOfDate`) only while the
 * candidate is still active — a candidate who left the pipeline without a
 * terminal entry event has an unknown exit, and an unknown exit is not "now".
 *
 * `window` keeps the stays on the same window as the visible reqs: a stay
 * counts when it was running at any point inside it, so a stay that started
 * before the window and is still open today is in, and one that ended before
 * the window is out.
 */
export function computeStageDwellMetricsFromEvents(
  events: Event[],
  candidates: Candidate[],
  stageMapping: StageMappingConfig,
  requisitions: Map<string, Requisition>,
  users: Map<string, User>,
  policies: SlaPolicy[] = DEFAULT_SLA_POLICIES,
  asOfDate: Date = new Date(),
  window?: { start: Date; end: Date }
): StageDwellMetric[] {
  const reqIds = new Set(requisitions.keys());
  const entriesByCandidate = groupStageEntries(events, stageMapping, { reqIds });

  const candidateById = new Map<string, Candidate>();
  for (const candidate of candidates) candidateById.set(candidate.candidate_id, candidate);

  // attributeDelay only varies by stage+req, but findUser linear-scans `users`
  // with toLowerCase() per call. At ~500k dwell metrics that dominated the run,
  // so memoize per stage|req (a few thousand distinct keys at most).
  const attributionCache = new Map<string, AttributionResult>();
  const attributeDelayCached = (stageKey: string, reqId: string): AttributionResult => {
    const key = `${stageKey}|${reqId}`;
    const cached = attributionCache.get(key);
    if (cached) return cached;
    const result = attributeDelay(stageKey, reqId, requisitions, users, policies);
    attributionCache.set(key, result);
    return result;
  };

  const metrics: StageDwellMetric[] = [];

  for (const [candidateId, entries] of entriesByCandidate) {
    const candidate = candidateById.get(candidateId);
    const stillOpen = candidate ? isOpenCandidate(candidate, stageMapping) : false;

    // A candidate id can carry entries for more than one req; keep the stays
    // separate so dwell is never measured across two pipelines.
    const byReq = new Map<string, StageEntry[]>();
    for (const entry of entries) {
      const list = byReq.get(entry.event.req_id);
      if (list) list.push(entry);
      else byReq.set(entry.event.req_id, [entry]);
    }

    for (const [reqId, reqEntries] of byReq) {
      // Collapse runs of same-stage events: the first entry anchors the stay,
      // so the duration is the whole stay, not the tail of it.
      const anchors: StageEntry[] = [];
      for (const entry of reqEntries) {
        const last = anchors[anchors.length - 1];
        if (last && last.stage === entry.stage) continue;
        anchors.push(entry);
      }

      const visits = new Map<string, number>();
      for (let i = 0; i < anchors.length; i++) {
        const anchor = anchors[i];
        const next = anchors[i + 1] ?? null;
        const visitNumber = (visits.get(anchor.stage) ?? 0) + 1;
        visits.set(anchor.stage, visitNumber);

        // Terminal stages are outcomes, not stays.
        if (isTerminalStage(anchor.stage)) continue;

        const exitedAt = next ? next.at : null;
        if (!exitedAt && !stillOpen) continue;

        // An open stay runs to "now"; a closed one runs to its exit.
        const rawEnd = exitedAt ?? asOfDate;
        if (rawEnd.getTime() < anchor.at.getTime()) continue;

        // Stay must have been running inside the window.
        if (window && (anchor.at > window.end || rawEnd < window.start)) continue;

        // Dwell is the OVERLAP with the window, not the whole stay. Without the
        // clip an open candidate who entered SCREEN 18 months ago reported ~570
        // days of dwell inside a 90-day range, and the same run was counted at
        // full length in every window it overlapped. The SLA breach check below
        // runs on this clipped dwell, so a breach means "breached within the
        // selected window".
        const startTime = window && anchor.at < window.start ? window.start : anchor.at;
        const endTime = window && rawEnd > window.end ? window.end : rawEnd;
        const dwellHours = (endTime.getTime() - startTime.getTime()) / (1000 * 60 * 60);
        if (dwellHours < 0) continue;

        const { breached, breachHours, policy } = checkSlaBreach(dwellHours, anchor.stage, policies);
        const attribution = attributeDelayCached(anchor.stage, reqId);

        metrics.push({
          req_id: reqId,
          candidate_id: candidateId,
          stage_key: anchor.stage,
          entered_at: anchor.at,
          exited_at: exitedAt,
          dwell_hours: dwellHours,
          breached,
          breach_hours: breachHours,
          sla_policy: policy,
          attribution_owner_type: attribution.owner_type,
          attribution_owner_id: attribution.owner_id,
          attribution_owner_name: attribution.owner_name,
          attribution_confidence: attribution.confidence,
          attribution_reasons: attribution.reasons,
          enter_event_id: anchor.event.event_id,
          exit_event_id: next?.event.event_id ?? null,
          is_observed: true,
          is_reentry: visitNumber > 1,
          visit_number: visitNumber,
          // The candidate arrived here from a later funnel stage.
          has_regression: i > 0 && isStageRegression(anchors[i - 1].stage, anchor.stage),
        });
      }
    }
  }

  return metrics;
}

// ============================================
// STAGE DWELL PERIOD BUILDING
// ============================================

/**
 * Build stage dwell periods from snapshot events for a single candidate+req
 */
export function buildStageDwellPeriods(
  events: SnapshotEvent[],
  candidateId: string,
  reqId: string
): StageDwellPeriod[] {
  // Filter to relevant events for this candidate+req
  const relevantEvents = events
    .filter(
      (e) =>
        e.candidate_id === candidateId &&
        e.req_id === reqId &&
        (e.event_type === 'STAGE_CHANGE' ||
          e.event_type === 'STAGE_REGRESSION' ||
          e.event_type === 'CANDIDATE_APPEARED')
    )
    .sort((a, b) => a.event_at.getTime() - b.event_at.getTime());

  const periods: StageDwellPeriod[] = [];

  // Find CANDIDATE_APPEARED event for initial stage
  const appearedEvent = relevantEvents.find((e) => e.event_type === 'CANDIDATE_APPEARED');

  // If appeared event exists, first period starts there
  if (appearedEvent && appearedEvent.to_canonical) {
    periods.push({
      stage_key: appearedEvent.to_canonical,
      entered_at: appearedEvent.event_at,
      exited_at: null,
      enter_event_id: appearedEvent.id,
      exit_event_id: null,
    });
  }

  // Process each stage change
  const stageChangeEvents = relevantEvents.filter(
    (e) => e.event_type === 'STAGE_CHANGE' || e.event_type === 'STAGE_REGRESSION'
  );

  for (const event of stageChangeEvents) {
    // Close previous period
    if (periods.length > 0 && periods[periods.length - 1].exited_at === null) {
      periods[periods.length - 1].exited_at = event.event_at;
      periods[periods.length - 1].exit_event_id = event.id;
    }

    // Open new period (if moving to non-terminal stage)
    if (event.to_canonical && !isTerminalStage(event.to_canonical)) {
      periods.push({
        stage_key: event.to_canonical,
        entered_at: event.event_at,
        exited_at: null,
        enter_event_id: event.id,
        exit_event_id: null,
      });
    }
  }

  return periods;
}

/**
 * Detect and handle stage regressions
 */
export function handleRegression(
  events: SnapshotEvent[],
  candidateId: string,
  reqId: string
): DwellPeriodWithRegressions[] {
  const periods = buildStageDwellPeriods(events, candidateId, reqId);

  // Track stage visits to detect re-entries
  const stageVisits: Map<string, number> = new Map();

  return periods.map((period) => {
    const visitCount = (stageVisits.get(period.stage_key) ?? 0) + 1;
    stageVisits.set(period.stage_key, visitCount);

    // Find any regression events during this period
    const regressionEvents = events.filter(
      (e) =>
        e.candidate_id === candidateId &&
        e.req_id === reqId &&
        e.event_type === 'STAGE_REGRESSION' &&
        e.event_at >= period.entered_at &&
        (!period.exited_at || e.event_at <= period.exited_at)
    );

    return {
      ...period,
      is_reentry: visitCount > 1,
      visit_number: visitCount,
      has_regression: regressionEvents.length > 0,
      regression_count: regressionEvents.length,
    };
  });
}

// ============================================
// DWELL TIME COMPUTATION
// ============================================

/**
 * Compute dwell hours from a period
 */
export function computeDwellHours(period: StageDwellPeriod, asOfDate: Date): number {
  const endTime = period.exited_at ?? asOfDate;
  const durationMs = endTime.getTime() - period.entered_at.getTime();
  return durationMs / (1000 * 60 * 60); // Convert to hours
}

/**
 * Check if SLA is breached
 */
export function checkSlaBreach(
  dwellHours: number,
  stageKey: string,
  policies: SlaPolicy[] = DEFAULT_SLA_POLICIES
): { breached: boolean; breachHours: number; policy: SlaPolicy | null } {
  const policy = policies.find((p) => p.stage_key === stageKey && p.enabled);

  if (!policy) {
    return { breached: false, breachHours: 0, policy: null };
  }

  const breached = dwellHours > policy.sla_hours;
  const breachHours = breached ? dwellHours - policy.sla_hours : 0;

  return { breached, breachHours, policy };
}

// ============================================
// ATTRIBUTION
// ============================================

/**
 * Convert an ID like "emily_watson_abc1" or "emily_watson" to "Emily Watson"
 * Falls back to the original string if it doesn't look like a name-based ID
 */
function humanizeOwnerId(id: string): string {
  if (!id) return 'Unknown';

  // Check if it looks like a name-based ID (contains underscores between name parts)
  // Pattern: firstname_lastname or firstname_lastname_suffix
  const parts = id.split('_');

  // If we have at least 2 parts and they look like name components (not all numbers/hex)
  if (parts.length >= 2) {
    // Take first two parts as first/last name, ignore any suffix
    const firstName = parts[0];
    const lastName = parts[1];

    // Only process if they look like names (alphabetic, reasonable length)
    if (
      firstName &&
      lastName &&
      /^[a-zA-Z]+$/.test(firstName) &&
      /^[a-zA-Z]+$/.test(lastName) &&
      firstName.length >= 2 &&
      lastName.length >= 2
    ) {
      const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
      return `${capitalize(firstName)} ${capitalize(lastName)}`;
    }
  }

  // Fallback: return original ID
  return id;
}

/**
 * Look up user by ID, trying multiple strategies
 */
function findUser(
  userId: string,
  users: Map<string, User>
): User | undefined {
  // Direct lookup
  const direct = users.get(userId);
  if (direct) return direct;

  // Try finding by partial match (for cases where IDs have suffixes)
  const userIdLower = userId.toLowerCase();
  for (const [key, user] of users) {
    // Check if either the key or name matches
    if (key.toLowerCase().startsWith(userIdLower) || userIdLower.startsWith(key.toLowerCase())) {
      return user;
    }
    // Also try matching by name (converted to ID format)
    const nameAsId = user.name?.toLowerCase().replace(/\s+/g, '_');
    if (nameAsId && (userIdLower.startsWith(nameAsId) || nameAsId.startsWith(userIdLower.split('_').slice(0, 2).join('_')))) {
      return user;
    }
  }

  return undefined;
}

/**
 * Attribute delay to an owner with confidence scoring
 */
export function attributeDelay(
  stageKey: string,
  reqId: string,
  requisitions: Map<string, Requisition>,
  users: Map<string, User>,
  policies: SlaPolicy[] = DEFAULT_SLA_POLICIES
): AttributionResult {
  const policy = policies.find((p) => p.stage_key === stageKey);
  const req = requisitions.get(reqId);

  // Rule 1: Use policy default owner, fall back to stage map
  const defaultOwner = policy?.owner_type ?? STAGE_OWNER_MAP[stageKey] ?? 'UNKNOWN';

  // Rule 2: Look up actual owner ID from requisition
  let ownerId: string | null = null;
  let ownerName: string | null = null;

  if (defaultOwner === 'HM' && req?.hiring_manager_id) {
    ownerId = req.hiring_manager_id;
    const user = findUser(req.hiring_manager_id, users);
    // Use user name if found, otherwise humanize the ID
    ownerName = user?.name ?? humanizeOwnerId(req.hiring_manager_id);
  } else if (defaultOwner === 'RECRUITER' && req?.recruiter_id) {
    ownerId = req.recruiter_id;
    const user = findUser(req.recruiter_id, users);
    // Use user name if found, otherwise humanize the ID
    ownerName = user?.name ?? humanizeOwnerId(req.recruiter_id);
  }

  // Rule 3: Determine confidence
  let confidence: AttributionConfidence = 'low';
  const reasons: string[] = [];

  if (policy) {
    reasons.push(`Stage ${stageKey} has SLA policy assigning to ${defaultOwner}`);
    confidence = 'medium';

    if (ownerId) {
      reasons.push(`Requisition has ${defaultOwner} assigned: ${ownerName}`);
      confidence = 'high';
    } else {
      reasons.push(`No ${defaultOwner} assigned to requisition`);
    }
  } else {
    reasons.push(`No SLA policy for stage ${stageKey}, defaulting to ${defaultOwner}`);
  }

  return {
    owner_type: ownerId ? defaultOwner : 'UNKNOWN',
    owner_id: ownerId,
    owner_name: ownerName,
    confidence,
    reasons,
  };
}

// ============================================
// STAGE DWELL METRIC COMPUTATION
// ============================================

/**
 * Compute full stage dwell metrics for all candidates from events
 */
export function computeStageDwellMetrics(
  events: SnapshotEvent[],
  requisitions: Map<string, Requisition>,
  users: Map<string, User>,
  policies: SlaPolicy[] = DEFAULT_SLA_POLICIES,
  asOfDate: Date = new Date()
): StageDwellMetric[] {
  // Group events by candidate+req
  const candidateReqPairs = new Map<string, { candidateId: string; reqId: string }>();
  for (const event of events) {
    if (event.candidate_id && event.req_id) {
      const key = `${event.candidate_id}:${event.req_id}`;
      if (!candidateReqPairs.has(key)) {
        candidateReqPairs.set(key, {
          candidateId: event.candidate_id,
          reqId: event.req_id,
        });
      }
    }
  }

  const metrics: StageDwellMetric[] = [];

  for (const { candidateId, reqId } of candidateReqPairs.values()) {
    const periods = handleRegression(events, candidateId, reqId);

    for (const period of periods) {
      const dwellHours = computeDwellHours(period, asOfDate);
      const { breached, breachHours, policy } = checkSlaBreach(
        dwellHours,
        period.stage_key,
        policies
      );
      const attribution = attributeDelay(period.stage_key, reqId, requisitions, users, policies);

      metrics.push({
        req_id: reqId,
        candidate_id: candidateId,
        stage_key: period.stage_key,
        entered_at: period.entered_at,
        exited_at: period.exited_at,
        dwell_hours: dwellHours,
        breached,
        breach_hours: breachHours,
        sla_policy: policy,
        attribution_owner_type: attribution.owner_type,
        attribution_owner_id: attribution.owner_id,
        attribution_owner_name: attribution.owner_name,
        attribution_confidence: attribution.confidence,
        attribution_reasons: attribution.reasons,
        enter_event_id: period.enter_event_id,
        exit_event_id: period.exit_event_id,
        is_observed: true,
        is_reentry: period.is_reentry,
        visit_number: period.visit_number,
        has_regression: period.has_regression,
      });
    }
  }

  return metrics;
}

// ============================================
// AGGREGATION / BOTTLENECK COMPUTATION
// ============================================

/**
 * Calculate percentile from sorted array
 */
function percentile(sortedValues: number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  const index = Math.ceil((p / 100) * sortedValues.length) - 1;
  return sortedValues[Math.max(0, Math.min(index, sortedValues.length - 1))];
}

/**
 * Calculate bottleneck score for ranking stages
 * Higher score = worse bottleneck
 *
 * Formula: (median_dwell * breach_rate * ln(candidate_count + 1)) / sla_hours
 */
function calculateBottleneckScore(
  medianDwellHours: number,
  breachRate: number,
  candidateCount: number,
  slaHours: number
): number {
  if (candidateCount === 0) return 0;

  const volumeFactor = Math.log(candidateCount + 1);
  const score = (medianDwellHours * breachRate * volumeFactor) / slaHours;

  return Math.round(score * 100) / 100;
}

/** The pointer a count keeps to the dwell record it counted. */
function dwellRef(m: StageDwellMetric): DwellRecordRef {
  return {
    candidate_id: m.candidate_id,
    req_id: m.req_id,
    stage_key: m.stage_key,
    entered_at: m.entered_at,
    breached: m.breached,
    breach_hours: m.breach_hours,
  };
}

/**
 * Compute stage bottleneck statistics
 */
export function computeStageBottlenecks(
  dwellMetrics: StageDwellMetric[],
  policies: SlaPolicy[] = DEFAULT_SLA_POLICIES
): StageBottleneck[] {
  // Group by stage
  const byStage = new Map<string, StageDwellMetric[]>();
  for (const metric of dwellMetrics) {
    const existing = byStage.get(metric.stage_key) ?? [];
    existing.push(metric);
    byStage.set(metric.stage_key, existing);
  }

  const bottlenecks: StageBottleneck[] = [];

  for (const [stageKey, metrics] of byStage) {
    // Skip stages with insufficient sample size
    if (metrics.length < SLA_THRESHOLDS.MIN_CANDIDATES_PER_STAGE) {
      continue;
    }

    // A stage is ranked against its own target; with none set there is
    // nothing to be late against, so it is not ranked (never an assumed 72h).
    const policy = policies.find((p) => p.stage_key === stageKey);
    if (!policy) continue;
    const sortedDwellHours = metrics.map((m) => m.dwell_hours).sort((a, b) => a - b);

    const medianDwellHours = percentile(sortedDwellHours, 50);
    const p90DwellHours = percentile(sortedDwellHours, 90);
    const breachCount = metrics.filter((m) => m.breached).length;
    const breachRate = breachCount / metrics.length;
    const totalBreachHours = metrics.reduce((sum, m) => sum + m.breach_hours, 0);

    const slaHours = policy.sla_hours;
    const bottleneckScore = calculateBottleneckScore(
      medianDwellHours,
      breachRate,
      metrics.length,
      slaHours
    );

    bottlenecks.push({
      stage_key: stageKey,
      display_name: policy.display_name,
      median_dwell_hours: Math.round(medianDwellHours * 10) / 10,
      p90_dwell_hours: Math.round(p90DwellHours * 10) / 10,
      candidate_count: metrics.length,
      breach_count: breachCount,
      breach_rate: Math.round(breachRate * 1000) / 1000,
      total_breach_hours: Math.round(totalBreachHours * 10) / 10,
      owner_type: policy?.owner_type ?? STAGE_OWNER_MAP[stageKey] ?? 'UNKNOWN',
      bottleneck_score: bottleneckScore,
      records: metrics.map(dwellRef),
    });
  }

  // Sort by bottleneck score descending
  return bottlenecks.sort((a, b) => b.bottleneck_score - a.bottleneck_score);
}

/**
 * Compute owner breach summaries
 */
export function computeOwnerBreachSummaries(
  dwellMetrics: StageDwellMetric[]
): OwnerBreachSummary[] {
  // Only include breached metrics with attribution
  const breachedMetrics = dwellMetrics.filter(
    (m) => m.breached && m.attribution_owner_id
  );

  // Group by owner
  const byOwner = new Map<string, StageDwellMetric[]>();
  for (const metric of breachedMetrics) {
    const key = `${metric.attribution_owner_type}:${metric.attribution_owner_id}`;
    const existing = byOwner.get(key) ?? [];
    existing.push(metric);
    byOwner.set(key, existing);
  }

  const summaries: OwnerBreachSummary[] = [];

  for (const [, metrics] of byOwner) {
    // Skip owners with insufficient breaches
    if (metrics.length < SLA_THRESHOLDS.MIN_BREACHES_FOR_LEADERBOARD) {
      continue;
    }

    const first = metrics[0];
    const totalBreachHours = metrics.reduce((sum, m) => sum + m.breach_hours, 0);
    const breachStages = [...new Set(metrics.map((m) => m.stage_key))];
    const reqIds = [...new Set(metrics.map((m) => m.req_id))];

    // Build a human-readable fallback name from the owner ID
    const fallbackName = first.attribution_owner_id
      ? humanizeOwnerId(first.attribution_owner_id)
      : 'Unknown Owner';

    summaries.push({
      owner_type: first.attribution_owner_type,
      owner_id: first.attribution_owner_id || 'unknown',
      owner_name: first.attribution_owner_name || fallbackName,
      breach_count: metrics.length,
      total_breach_hours: Math.round(totalBreachHours * 10) / 10,
      avg_breach_hours: Math.round((totalBreachHours / metrics.length) * 10) / 10,
      breach_stages: breachStages,
      req_ids: reqIds,
      records: metrics.map(dwellRef),
    });
  }

  // Sort by breach count descending
  return summaries.sort((a, b) => b.breach_count - a.breach_count);
}

/**
 * Compute requisition breach summaries
 */
export function computeReqBreachSummaries(
  dwellMetrics: StageDwellMetric[],
  requisitions: Map<string, Requisition>,
  users: Map<string, User>,
  asOfDate: Date = new Date()
): ReqBreachSummary[] {
  // Only include breached metrics
  const breachedMetrics = dwellMetrics.filter((m) => m.breached);

  // Group by req
  const byReq = new Map<string, StageDwellMetric[]>();
  for (const metric of breachedMetrics) {
    const existing = byReq.get(metric.req_id) ?? [];
    existing.push(metric);
    byReq.set(metric.req_id, existing);
  }

  // Unique candidates per req, in one pass. Re-scanning every dwell metric
  // inside the per-req loop was quadratic on event-derived data.
  const candidatesByReq = new Map<string, Set<string>>();
  for (const metric of dwellMetrics) {
    const seen = candidatesByReq.get(metric.req_id);
    if (seen) seen.add(metric.candidate_id);
    else candidatesByReq.set(metric.req_id, new Set([metric.candidate_id]));
  }

  const summaries: ReqBreachSummary[] = [];

  for (const [reqId, metrics] of byReq) {
    const req = requisitions.get(reqId);

    const totalBreachHours = metrics.reduce((sum, m) => sum + m.breach_hours, 0);
    const worstMetric = metrics.reduce((worst, m) =>
      m.breach_hours > worst.breach_hours ? m : worst
    );

    // Count unique candidates for this req across all dwell metrics
    const candidateCount = candidatesByReq.get(reqId)?.size ?? 0;

    // Days open
    const openedAt = req?.opened_at;
    // Data truth: no opened date means age is unknown, not zero.
    const daysOpen = openedAt
      ? calendarDays(asOfDate, openedAt)
      : null;

    const recruiterName = req?.recruiter_id
      ? users.get(req.recruiter_id)?.name ?? req.recruiter_id
      : null;
    const hmName = req?.hiring_manager_id
      ? users.get(req.hiring_manager_id)?.name ?? req.hiring_manager_id
      : null;

    summaries.push({
      req_id: reqId,
      req_number: req?.req_number ?? null,
      req_title: req?.req_title ?? reqId,
      recruiter_id: req?.recruiter_id ?? null,
      recruiter_name: recruiterName,
      hiring_manager_id: req?.hiring_manager_id ?? null,
      hiring_manager_name: hmName,
      breach_count: metrics.length,
      total_breach_hours: Math.round(totalBreachHours * 10) / 10,
      worst_stage: worstMetric.stage_key,
      worst_breach_hours: Math.round(worstMetric.breach_hours * 10) / 10,
      days_open: daysOpen,
      candidate_count: candidateCount,
      breach_records: metrics.map(dwellRef),
      candidate_ids: [...(candidatesByReq.get(reqId) ?? [])],
    });
  }

  // Sort by total breach hours descending
  return summaries.sort((a, b) => b.total_breach_hours - a.total_breach_hours);
}

// ============================================
// MAIN BOTTLENECK SUMMARY
// ============================================

/**
 * Compute full bottleneck summary
 */
export function computeBottleneckSummary(
  events: SnapshotEvent[],
  snapshots: DataSnapshot[],
  requisitions: Map<string, Requisition>,
  users: Map<string, User>,
  dateRange: { start: Date; end: Date },
  policies: SlaPolicy[] = DEFAULT_SLA_POLICIES
): BottleneckSummary {
  const asOfDate = new Date();

  // Check coverage
  const coverage = checkCoverageSufficiency(snapshots, dateRange);

  // Compute dwell metrics
  const dwellMetrics = computeStageDwellMetrics(
    events,
    requisitions,
    users,
    policies,
    asOfDate
  );

  return summarizeDwellMetrics(
    dwellMetrics,
    requisitions,
    users,
    dateRange,
    coverage,
    policies,
    asOfDate
  );
}

/**
 * Aggregate already-computed dwell metrics into a bottleneck summary. Callers
 * that build dwell metrics themselves (the event-derived path) reuse them here
 * instead of computing the same metrics twice.
 */
export function summarizeDwellMetrics(
  dwellMetrics: StageDwellMetric[],
  requisitions: Map<string, Requisition>,
  users: Map<string, User>,
  dateRange: { start: Date; end: Date },
  coverage: SnapshotCoverage,
  policies: SlaPolicy[] = DEFAULT_SLA_POLICIES,
  asOfDate: Date = new Date()
): BottleneckSummary {
  // Compute aggregations
  const topStages = computeStageBottlenecks(dwellMetrics, policies);
  const topOwners = computeOwnerBreachSummaries(dwellMetrics);
  const topReqs = computeReqBreachSummaries(dwellMetrics, requisitions, users, asOfDate);

  // Breach counts by stage
  const breachCounts: Record<string, number> = {};
  for (const metric of dwellMetrics.filter((m) => m.breached)) {
    breachCounts[metric.stage_key] = (breachCounts[metric.stage_key] ?? 0) + 1;
  }

  // Breach counts by owner type
  const breachByOwnerType: Record<SlaOwnerType, number> = {
    HM: 0,
    RECRUITER: 0,
    OPS: 0,
    UNKNOWN: 0,
  };
  const breachRecordsByOwnerType: Record<SlaOwnerType, DwellRecordRef[]> = {
    HM: [],
    RECRUITER: [],
    OPS: [],
    UNKNOWN: [],
  };
  for (const metric of dwellMetrics.filter((m) => m.breached)) {
    breachByOwnerType[metric.attribution_owner_type] += 1;
    breachRecordsByOwnerType[metric.attribution_owner_type].push(dwellRef(metric));
  }

  // Unique candidates analyzed
  const uniqueCandidates = new Set(dwellMetrics.map((m) => m.candidate_id));

  return {
    top_stages: topStages,
    top_reqs: topReqs.slice(0, 20), // Top 20 reqs
    top_owners: topOwners.slice(0, 10), // Top 10 owners
    breach_counts: breachCounts,
    breach_by_owner_type: breachByOwnerType,
    breach_records_by_owner_type: breachRecordsByOwnerType,
    coverage,
    date_range: dateRange,
    total_candidates_analyzed: uniqueCandidates.size,
    total_dwell_records: dwellMetrics.length,
    computed_at: asOfDate,
  };
}

/**
 * Get SLA owner type for a stage
 */
export function getSlaOwnerType(
  stageKey: string,
  policies: SlaPolicy[] = DEFAULT_SLA_POLICIES
): SlaOwnerType {
  const policy = policies.find((p) => p.stage_key === stageKey);
  return policy?.owner_type ?? STAGE_OWNER_MAP[stageKey] ?? 'UNKNOWN';
}

/**
 * Check if a stage movement is a regression
 */
export function isStageRegression(fromStage: string, toStage: string): boolean {
  // Terminal stages are never regressions
  if (isTerminalStage(toStage)) {
    return false;
  }

  // Define stage order for comparison
  const stageOrder = [
    'LEAD',
    'APPLIED',
    'SCREEN',
    'HM_SCREEN',
    'ONSITE',
    'FINAL',
    'OFFER',
    'HIRED',
  ];

  const fromIndex = stageOrder.indexOf(fromStage);
  const toIndex = stageOrder.indexOf(toStage);

  // If either stage is not in the order, we can't determine regression
  if (fromIndex === -1 || toIndex === -1) {
    return false;
  }

  // It's a regression if moving backward in the funnel
  return toIndex < fromIndex;
}
