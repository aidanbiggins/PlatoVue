// The stage baselines as they stood before the 2026-09-30 performance pass
// (base 78c1927d), kept verbatim for the parity test, except that intervals
// count calendar days (shared/calendarDays, 2026-11-01).
/* eslint-disable */
import type { Event, Requisition } from '../../../types/entities';
import { EventType } from '../../../types/entities';
import { validOperationalDate, verifiedGreenhouseStageVisit } from '../../openReqStatusService';
import { calendarDays } from '../../../../shared/calendarDays';

export interface OperationalStageBaseline {
  medianDays: number;
  sampleSize: number;
  cohort: string;
  periodStart: string;
  periodEnd: string;
  basis: string;
}

interface Interval {
  stage: string;
  functionName: string | null;
  level: string | null;
  days: number;
}

export function buildOperationalStageBaselines(requisitions: Requisition[], events: Event[], cutoff: Date) {
  const reqById = new Map(requisitions.map(req => [req.req_id, req]));
  const byApplication = new Map<string, Event[]>();
  const periodStart = new Date(cutoff);
  periodStart.setUTCFullYear(periodStart.getUTCFullYear() - 1);
  const seen = new Set<string>();
  const byStage = new Map<string, Interval[]>();
  for (const event of events) {
    if (seen.has(event.event_id) || !validOperationalDate(event.event_at, cutoff)) continue;
    const visit = verifiedGreenhouseStageVisit(event, cutoff);
    if (visit) {
      seen.add(event.event_id);
      const req = reqById.get(event.req_id);
      if (req && visit.exited && visit.exited >= periodStart && event.to_stage) {
        const bucket = byStage.get(event.to_stage) || [];
        bucket.push({ stage: event.to_stage, functionName: req.function, level: req.level, days: calendarDays(visit.exited, visit.entered) });
        byStage.set(event.to_stage, bucket);
      }
      continue;
    }
    if (event.candidate_id.startsWith('gh-app-') || event.req_id.startsWith('gh-job-')) continue;
    if (![EventType.STAGE_CHANGE, EventType.REJECTION_SENT, EventType.CANDIDATE_WITHDREW].includes(event.event_type)) continue;
    if (event.event_type === EventType.STAGE_CHANGE && !event.to_stage) continue;
    seen.add(event.event_id);
    const key = JSON.stringify([event.req_id, event.candidate_id]);
    const bucket = byApplication.get(key) || [];
    bucket.push(event); byApplication.set(key, bucket);
  }
  for (const entries of byApplication.values()) {
    entries.sort((first, second) => first.event_at.getTime() - second.event_at.getTime());
    let entered: Event | null = null;
    for (const event of entries) {
      const terminal = event.event_type === EventType.REJECTION_SENT || event.event_type === EventType.CANDIDATE_WITHDREW;
      if (!terminal && entered && event.to_stage === entered.to_stage) continue;
      if (entered && event.from_stage === entered.to_stage && event.event_at >= periodStart) {
        const req = reqById.get(event.req_id);
        const days = calendarDays(event.event_at, entered.event_at);
        if (req && days >= 0 && entered.to_stage) {
          const bucket = byStage.get(entered.to_stage) || [];
          bucket.push({ stage: entered.to_stage, functionName: req.function, level: req.level, days });
          byStage.set(entered.to_stage, bucket);
        }
      }
      entered = terminal ? null : event;
    }
  }
  const cache = new Map<string, OperationalStageBaseline | null>();
  return (req: Requisition, stage: string): OperationalStageBaseline | null => {
    const cacheKey = JSON.stringify([req.function, req.level, stage]);
    if (cache.has(cacheKey)) return cache.get(cacheKey) || null;
    const all = byStage.get(stage) || [];
    const tiers = [
      { label: `${req.function} · ${req.level}`, intervals: req.function && req.level ? all.filter(interval => interval.functionName === req.function && interval.level === req.level) : [] },
      { label: `${req.function}`, intervals: req.function ? all.filter(interval => interval.functionName === req.function) : [] },
      { label: 'Company · exact recorded stage', intervals: all },
    ];
    const selected = tiers.find(tier => tier.intervals.length >= 30);
    if (!selected) { cache.set(cacheKey, null); return null; }
    const days = selected.intervals.map(interval => interval.days).sort((first, second) => first - second);
    const middle = Math.floor(days.length / 2);
    const baseline = { medianDays: days.length % 2 ? days[middle] : (days[middle - 1] + days[middle]) / 2,
      sampleSize: days.length, cohort: selected.label, periodStart: periodStart.toISOString(), periodEnd: cutoff.toISOString(),
      basis: 'Completed recorded stage intervals in loaded history; repeat visits count separately, and rejection/withdrawal exits are included. At least 30 intervals are required. Greenhouse first-observation events are excluded because they do not preserve complete repeat visits.',
    };
    cache.set(cacheKey, baseline);
    return baseline;
  };
}

// Jest runs every file under __tests__; this one is a helper for openReqBuildParity.test.ts.
test('module loads', () => {});
