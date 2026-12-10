// Pipeline Simulator — deterministic weekly-flow model for counterfactual ETA deltas.
// All candidate quantities are floating-point; no integer rounding at stage boundaries.

import type { SimConfig, SimResult } from '../types/onTrackPlanTypes';
import type { Event, Candidate } from '../types/entities';
import { calendarDays } from '../../shared/calendarDays';

// ===== CORE SIMULATION =====

interface StageState {
  stage: string;
  delayPipeline: number[];   // ring buffer of length latencyWeeks (floats)
  backlog: number;           // ready-to-process (float)
  capacityPerWeek: number;
  conversionRate: number;
  // tracking
  utilizationSum: number;
  peakBacklog: number;
  initialBacklog: number;
}

export function simulatePipeline(config: SimConfig): SimResult {
  const { stages, weeklyInflow, maxWeeks, targetHires } = config;

  // Initialize stage states
  const states: StageState[] = stages.map(s => ({
    stage: s.stage,
    delayPipeline: new Array(Math.max(1, s.latencyWeeks)).fill(0),
    backlog: s.initialBacklog,
    capacityPerWeek: s.capacityPerWeek,
    conversionRate: s.conversionRate,
    utilizationSum: 0,
    peakBacklog: s.initialBacklog,
    initialBacklog: s.initialBacklog,
  }));

  let cumulativeHires = 0;
  let weeksRun = 0;

  for (let week = 0; week < maxWeeks; week++) {
    weeksRun = week + 1;

    // Inflow enters first stage's delay pipeline
    if (states.length > 0) {
      states[0].delayPipeline.unshift(weeklyInflow);
    }

    for (let i = 0; i < states.length; i++) {
      const st = states[i];

      // Graduate: candidates at end of delay pipeline become ready
      const graduated = st.delayPipeline.pop() ?? 0;
      st.backlog += graduated;

      // Process: min(backlog, capacity)
      const processed = Math.min(st.backlog, st.capacityPerWeek);

      // Pass: float, NO rounding
      const passed = processed * st.conversionRate;

      // Update backlog
      st.backlog -= processed;

      // Track utilization (guard Infinity capacity)
      if (Number.isFinite(st.capacityPerWeek) && st.capacityPerWeek > 0) {
        st.utilizationSum += processed / st.capacityPerWeek;
      }

      // Track peak backlog
      if (st.backlog > st.peakBacklog) {
        st.peakBacklog = st.backlog;
      }

      // Enqueue into next stage or count as hires
      if (i < states.length - 1) {
        states[i + 1].delayPipeline.unshift(passed);
      } else {
        cumulativeHires += passed;
      }
    }

    if (cumulativeHires >= targetHires) break;
  }

  // Build results
  const stageUtilization: Record<string, number> = {};
  const stageBacklogGrowth: Record<string, number> = {};
  const peakBacklogs: Record<string, number> = {};

  for (const st of states) {
    const avgUtil = Number.isFinite(st.capacityPerWeek) && st.capacityPerWeek > 0 && weeksRun > 0
      ? st.utilizationSum / weeksRun
      : 0;
    stageUtilization[st.stage] = avgUtil;
    stageBacklogGrowth[st.stage] = st.backlog - st.initialBacklog;
    peakBacklogs[st.stage] = st.peakBacklog;
  }

  return {
    etaDays: weeksRun * 7,
    feasible: cumulativeHires >= targetHires,
    stageUtilization,
    stageBacklogGrowth,
    peakBacklogs,
  };
}

// ===== BOTTLENECK DETECTION =====

export function isBottleneck(result: SimResult, stage: string): boolean {
  return (result.stageUtilization[stage] ?? 0) > 0.95
      || (result.stageBacklogGrowth[stage] ?? 0) > 0;
}

// ===== OBSERVED INFLOW =====

/**
 * Compute observed weekly inflow for a req from historical candidate entry data.
 * Returns median non-zero weekly entry rate over the last `lookbackWeeks` weeks.
 * Returns -1 if insufficient data (< 3 non-zero weeks), signaling caller to use fallback.
 */
export function computeObservedInflow(
  reqId: string,
  candidates: Candidate[],
  events: Event[],
  lookbackWeeks: number = 8,
  asOfDate?: Date
): number {
  const now = asOfDate ? asOfDate.getTime() : Date.now();
  const cutoff = now - lookbackWeeks * 7 * 86400000;

  // Find candidates for this req
  const reqCandidateIds = new Set<string>();
  for (const c of candidates) {
    if (c.req_id === reqId) reqCandidateIds.add(c.candidate_id);
  }

  if (reqCandidateIds.size === 0) return -1;

  // Find earliest event per candidate within lookback window
  const earliestByCandidate = new Map<string, number>();
  for (const e of events) {
    if (!reqCandidateIds.has(e.candidate_id)) continue;
    const ts = e.event_at?.getTime();
    if (!ts || ts < cutoff || ts > now) continue;
    const existing = earliestByCandidate.get(e.candidate_id);
    if (existing === undefined || ts < existing) {
      earliestByCandidate.set(e.candidate_id, ts);
    }
  }

  if (earliestByCandidate.size === 0) return -1;

  // Bucket by ISO week number (relative to cutoff). The window touches one
  // more calendar date than it has days (the cutoff's and today's are both
  // partial), so today joins the last week rather than making a week of its own.
  const weekBuckets = new Map<number, number>();
  const cutoffDate = new Date(cutoff);
  for (const ts of earliestByCandidate.values()) {
    const weekIndex = Math.min(lookbackWeeks - 1, Math.floor(calendarDays(new Date(ts), cutoffDate) / 7));
    weekBuckets.set(weekIndex, (weekBuckets.get(weekIndex) ?? 0) + 1);
  }

  // Collect non-zero weeks
  const nonZeroWeeks = Array.from(weekBuckets.values()).filter(v => v > 0);
  if (nonZeroWeeks.length < 3) return -1;

  // Return median
  nonZeroWeeks.sort((a, b) => a - b);
  const mid = Math.floor(nonZeroWeeks.length / 2);
  return nonZeroWeeks.length % 2 === 1
    ? nonZeroWeeks[mid]
    : (nonZeroWeeks[mid - 1] + nonZeroWeeks[mid]) / 2;
}
