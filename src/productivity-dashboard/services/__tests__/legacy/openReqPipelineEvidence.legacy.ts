// The Open Req pipeline evidence builder as it stood before the 2026-09-30
// performance pass (base 78c1927d), kept verbatim so the parity test can
// prove the faster builder returns exactly the same evidence. Ages count
// calendar days (shared/calendarDays, 2026-11-01), as the live builder does.
/* eslint-disable */
import { CandidateDisposition, CanonicalStage, EventType, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Event, Requisition } from '../../../types/entities';
import type { DashboardConfig } from '../../../types/config';
import { PIPELINE_STAGES, openReqStageVisibility, pipelineStage } from '../../openReqStageVisibility';
import { hiringRequisitions, isReviewQueue } from '../../requisitionPurpose';
import type { PipelineStage } from '../../openReqStageVisibility';
import { currentOperationalStageEntry, validOperationalDate } from '../../openReqStatusService';
import type { OpenReqRow } from '../../openReqStatusService';
import { buildOperationalStageBaselines } from './openReqStageBaselines.legacy';
import { openReqThresholds } from '../../openReqThresholds';
import { createProjectionModel } from './openReqProjection.legacy';
import type { FeedbackSignal } from './openReqProjection.legacy';
import type { ApplicationJourney, ReqPipelineEvidence, StageEvidence } from '../../openReqPipelineEvidence';
import { getNormalizedSource, hasLeftPipeline } from '../../enrichment/selectors';
import { calendarDays } from '../../../../shared/calendarDays';

const DAY = 86400000;
const rank = (stage: PipelineStage) => PIPELINE_STAGES.findIndex(item => item.key === stage);
const metadata = (event: Event): Record<string, unknown> => {
  try { const parsed = JSON.parse(event.metadata_json || '{}'); return parsed && typeof parsed === 'object' ? parsed : {}; } catch { return {}; }
};
const parseDate = (value: unknown): Date | null => {
  if (typeof value !== 'string') return null;
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
};

export function buildOpenReqPipelineEvidenceLegacy(requisitions: Requisition[], candidates: Candidate[], events: Event[], config: DashboardConfig, cutoff: Date) {
  const visibleStages = openReqStageVisibility(requisitions, candidates, events, config, cutoff).filter(stage => stage.visible);
  const workflow = visibleStages.filter(stage => stage.key !== 'Other');
  const nextStage = (source: PipelineStage) => workflow.find(stage => rank(stage.key) > rank(source));
  const canonicalCache = new Map<string, PipelineStage>();
  const canonical = (raw: string | null | undefined): PipelineStage => {
    if (!raw) return 'Other';
    const cached = canonicalCache.get(raw);
    if (cached) return cached;
    const value = pipelineStage(raw, config);
    canonicalCache.set(raw, value);
    return value;
  };
  const reqById = new Map(requisitions.map(req => [req.req_id, req]));
  const byApplication = new Map<string, Event[]>();
  const eventIds = new Set<string>();
  for (const event of events) {
    if (eventIds.has(event.event_id) || !Number.isFinite(event.event_at?.getTime())) continue;
    eventIds.add(event.event_id);
    const key = JSON.stringify([event.req_id, event.candidate_id]);
    const bucket = byApplication.get(key) || [];
    bucket.push(event); byApplication.set(key, bucket);
  }
  const byReq = new Map<string, ApplicationJourney[]>();
  const candidateIds = new Set<string>();
  const recentStart = cutoff.getTime() - 7 * DAY;
  const totals = new Map<string, Map<PipelineStage, { passed: number; total: number }>>();
  const model = createProjectionModel(PIPELINE_STAGES.map(stage => stage.key));
  const transitions = new Map<string, Map<PipelineStage, { passed: number; total: number }>>();
  const addOutcome = (cohort: string, stage: PipelineStage, passed: boolean) => {
    const stages = totals.get(cohort) || new Map();
    const count = stages.get(stage) || { passed: 0, total: 0 };
    count.total++; if (passed) count.passed++;
    stages.set(stage, count); totals.set(cohort, stages);
  };
  for (const candidate of candidates) {
    const key = JSON.stringify([candidate.req_id, candidate.candidate_id]);
    if (candidateIds.has(key) || !reqById.has(candidate.req_id)) continue;
    candidateIds.add(key);
    const entries = byApplication.get(key) || [];
    const reached: ApplicationJourney['reached'] = new Map();
    const recentEntries = new Set<PipelineStage>();
    const add = (stage: PipelineStage, date: Date | null) => {
      if (stage === 'Other') return;
      const previous = reached.get(stage);
      const first = previous?.first && (!date || previous.first < date) ? previous.first : date;
      reached.set(stage, { first, recent: !!first && first.getTime() > recentStart });
    };
    const acceptedAt = validOperationalDate(candidate.offer_accepted_at, cutoff);
    if (acceptedAt) add(CanonicalStage.OFFER, null);
    const active = candidate.disposition === CandidateDisposition.Active && !acceptedAt;
    const current = canonical(candidate.current_stage);
    if (active) add(current, null);
    const dates: [PipelineStage, Date | null | undefined][] = [
      [CanonicalStage.APPLIED, candidate.applied_at], [CanonicalStage.SCREEN, candidate.stage_timestamps?.screen_at],
      [CanonicalStage.HM_SCREEN, candidate.stage_timestamps?.hm_screen_at], [CanonicalStage.ONSITE, candidate.stage_timestamps?.onsite_at],
      [CanonicalStage.FINAL, candidate.stage_timestamps?.final_at], [CanonicalStage.OFFER, candidate.offer_extended_at],
    ];
    for (const [stage, date] of dates) { const valid = validOperationalDate(date, cutoff); if (valid) add(stage, valid); }
    let nextInterview: ApplicationJourney['nextInterview'] = null;
    let plannedStart: Date | null = null;
    let terminalEventTime = -Infinity;
    for (const event of entries) {
      if (event.event_type === EventType.INTERVIEW_SCHEDULED) {
        const status = metadata(event).status;
        if (active && event.event_at > cutoff && rank(canonical(event.to_stage)) >= rank(current) && status !== 'cancelled' && status !== 'canceled' && (!nextInterview || event.event_at < nextInterview.at)) {
          nextInterview = { at: event.event_at, stage: canonical(event.to_stage) };
        }
        continue;
      }
      if (!validOperationalDate(event.event_at, cutoff)) continue;
      if (event.event_type === EventType.STAGE_CHANGE && event.from_stage && event.from_stage !== event.to_stage && event.event_at.getTime() > recentStart) recentEntries.add(canonical(event.to_stage));
      if ([EventType.REJECTION_SENT, EventType.CANDIDATE_WITHDREW, EventType.OFFER_DECLINED].includes(event.event_type)) terminalEventTime = Math.max(terminalEventTime, event.event_at.getTime());
      if ([EventType.STAGE_CHANGE, EventType.SCREEN_COMPLETED, EventType.INTERVIEW_COMPLETED, EventType.OFFER_EXTENDED].includes(event.event_type)) add(canonical(event.to_stage), event.event_at);
      if (acceptedAt && event.event_type === EventType.OFFER_ACCEPTED && event.event_at.getTime() === acceptedAt.getTime()) plannedStart = parseDate(metadata(event).planned_start_at);
    }
    // The offer's start date also lives on the application (migration 079);
    // use it when the acceptance event does not carry one.
    if (acceptedAt && !plannedStart && candidate.planned_start_at && Number.isFinite(candidate.planned_start_at.getTime())) plannedStart = candidate.planned_start_at;
    const entry = currentOperationalStageEntry(candidate, entries, cutoff);
    if (active && entry) add(current, entry);
    if (active && entry && entry.getTime() > recentStart) recentEntries.add(current);
    for (const stage of recentEntries) { const visit = reached.get(stage); if (visit) visit.recent = true; }
    const observed = reached.get(current)?.first;
    const offerSent = validOperationalDate(candidate.offer_extended_at, cutoff);
    const journey: ApplicationJourney = { candidate, current, active, reached,
      ageDays: entry ? calendarDays(cutoff, entry) : null,
      stageEnteredAt: entry ?? null,
      observedAgeDays: observed ? calendarDays(cutoff, observed) : null,
      offerAgeDays: offerSent ? calendarDays(cutoff, offerSent) : null,
      nextInterview, acceptedAt, plannedStart, outcomes: new Map(),
    };
    const terminal = validOperationalDate(candidate.rejected_at, cutoff) || validOperationalDate(candidate.withdrawn_at, cutoff) || validOperationalDate(candidate.offer_declined_at, cutoff) || (Number.isFinite(terminalEventTime) ? new Date(terminalEventTime) : null);
    const feedbackBefore = (stage: PipelineStage, before: Date): FeedbackSignal => {
      const reviewers = new Map<string, { at: number; positive: boolean }>();
      for (const event of entries) {
        if (event.event_type !== EventType.FEEDBACK_SUBMITTED || event.event_at >= before || event.event_at > cutoff || rank(canonical(event.to_stage)) < 0 || rank(canonical(event.to_stage)) > rank(stage)) continue;
        const value = metadata(event);
        const recommendation = value.overall_recommendation;
        if (!['yes', 'strong_yes', 'definitely_yes', 'no', 'definitely_not', 'definitely_no'].includes(String(recommendation))) continue;
        const reviewer = String(value.interviewer_id || event.actor_user_id || event.event_id);
        const feedbackKey = `${canonical(event.to_stage)}:${reviewer}`;
        if ((reviewers.get(feedbackKey)?.at || 0) < event.event_at.getTime()) reviewers.set(feedbackKey, { at: event.event_at.getTime(), positive: ['yes', 'strong_yes', 'definitely_yes'].includes(String(recommendation)) });
      }
      const values = [...reviewers.values()];
      return !values.length ? 'none' : values.every(value => value.positive) ? 'positive' : values.every(value => !value.positive) ? 'negative' : 'mixed';
    };
    journey.feedback = feedbackBefore(current, new Date(cutoff.getTime() + 1));
    const outcomeAt = acceptedAt || (!active ? terminal : null);
    if (outcomeAt && !isReviewQueue(candidate.req_id, config)) for (const [source, visit] of reached) {
      if (!visit.first || visit.first > outcomeAt) continue;
      const later = [...reached].filter(([destination, entry]) => rank(destination) > rank(source) && entry.first && entry.first >= visit.first! && entry.first <= outcomeAt);
      const exit = later.reduce((earliest, [, entry]) => entry.first! < earliest ? entry.first! : earliest, outcomeAt);
      const feedback = feedbackBefore(source, exit);
      const req = reqById.get(candidate.req_id)!;
      model.add(req, source, 'accepted', feedback, !!acceptedAt, getNormalizedSource(candidate));
      for (const destination of PIPELINE_STAGES.filter(stage => rank(stage.key) > rank(source))) model.add(req, source, destination.key, feedback, later.some(([stage]) => stage === destination.key), getNormalizedSource(candidate));
    }
    for (const [source, visit] of reached) {
      if (!visit.first) continue;
      const destination = nextStage(source)?.key;
      const progressed = [...reached].some(([stage, entry]) => rank(stage) > rank(source) && entry.first && entry.first >= visit.first!);
      // Owner decision 2026-10-17: a known exit (rejected, withdrew, transferred) with this as the furthest stage counts without an exit date.
      const knownExit = !progressed && !(acceptedAt && acceptedAt >= visit.first) && ![...reached].some(([stage, entry]) => rank(stage) > rank(source) && entry.first) && hasLeftPipeline(candidate);
      if (!progressed && !(acceptedAt && acceptedAt >= visit.first) && !knownExit && (!terminal || terminal < visit.first || active)) continue;
      const passed = destination ? !!reached.get(destination)?.first && reached.get(destination)!.first! >= visit.first : !!acceptedAt;
      const own = transitions.get(candidate.req_id) || new Map();
      const count = own.get(source) || { passed: 0, total: 0 };
      count.total++; if (passed) count.passed++;
      own.set(source, count); transitions.set(candidate.req_id, own);
    }
    for (const [stage, visit] of reached) {
      if (!visit.first) continue;
      const passed = (!!acceptedAt && acceptedAt >= visit.first) || [...reached].some(([other, destination]) => rank(other) > rank(stage) && !!destination.first && destination.first >= visit.first!);
      if (!passed && (!terminal || terminal < visit.first)) continue;
      journey.outcomes.set(stage, passed);
      if (isReviewQueue(candidate.req_id, config)) continue;
      addOutcome('company', stage, passed);
      addOutcome(`req:${candidate.req_id}`, stage, passed);
      const functionName = reqById.get(candidate.req_id)?.function;
      if (functionName) addOutcome(`function:${functionName}`, stage, passed);
      const level = reqById.get(candidate.req_id)?.level;
      if (functionName && level) addOutcome(`cohort:${JSON.stringify([functionName, level])}`, stage, passed);
    }
    const reqStatus = reqById.get(candidate.req_id)?.status;
    if (reqStatus === RequisitionStatus.Open || reqStatus === RequisitionStatus.OnHold) {
      const bucket = byReq.get(candidate.req_id) || [];
      bucket.push(journey); byReq.set(candidate.req_id, bucket);
    }
  }
  const baseline = buildOperationalStageBaselines(hiringRequisitions(requisitions, config), events, cutoff);
  const ratio = openReqThresholds(config.openReqThresholds).stageAgeRatio;
  const cache = new Map<string, ReqPipelineEvidence>();
  const evidenceFor = (row: OpenReqRow): ReqPipelineEvidence => {
    const reviewQueue = isReviewQueue(row.req.req_id, config);
    const cached = cache.get(row.req.req_id);
    if (cached) return cached;
    const journeys = [...(byReq.get(row.req.req_id) || [])].sort((first, second) => (second.ageDays ?? second.observedAgeDays ?? -1) - (first.ageDays ?? first.observedAgeDays ?? -1) || first.candidate.candidate_id.localeCompare(second.candidate.candidate_id));
    const stages: StageEvidence[] = [...PIPELINE_STAGES, { key: 'Other' as const, label: 'Unmapped' }].map(stage => {
      const current = journeys.filter(journey => journey.active && journey.current === stage.key);
      const ever = journeys.filter(journey => journey.reached.has(stage.key));
      const assessed = reviewQueue ? [] : current.filter(journey => journey.ageDays !== null && (baseline(row.req, journey.candidate.current_stage)?.medianDays || 0) > 0);
      const resolved = journeys.filter(journey => journey.outcomes.has(stage.key));
      const own = totals.get(`req:${row.req.req_id}`)?.get(stage.key);
      const destination = nextStage(stage.key);
      const benchmark = stage.key === CanonicalStage.ONSITE || destination?.key !== PIPELINE_STAGES[rank(stage.key) + 1]?.key ? undefined : config.pipelineBenchmarks?.stages.find(item => item.stage === stage.key);
      let expected: StageEvidence['expected'] = null;
      const matchedCohort = row.req.function && row.req.level ? `cohort:${JSON.stringify([row.req.function, row.req.level])}` : null;
      for (const cohort of [...(matchedCohort ? [matchedCohort] : []), ...(row.req.function ? [`function:${row.req.function}`] : []), 'company']) {
        const count = totals.get(cohort)?.get(stage.key);
        const total = (count?.total || 0) - (own?.total || 0);
        if (total >= 30) { expected = { rate: ((count?.passed || 0) - (own?.passed || 0)) / total, sample: total, cohort: cohort === 'company' ? 'Company history' : cohort === matchedCohort ? `${row.req.function} · ${row.req.level} history` : `${row.req.function} history` }; break; }
      }
      return { ...stage, current, ever, recent: ever.filter(journey => journey.reached.get(stage.key)?.recent),
        assessed: assessed.length, stale: row.condition === 'Paused' ? [] : assessed.filter(journey => !journey.nextInterview && journey.ageDays! > baseline(row.req, journey.candidate.current_stage)!.medianDays * ratio),
        scheduled: current.filter(journey => journey.nextInterview).length,
        resolved, passed: resolved.filter(journey => journey.outcomes.get(stage.key)).length, expected: reviewQueue ? null : expected,
        transition: reviewQueue || stage.key === 'Other' ? undefined : {
          destination: destination?.label || 'Accepted',
          observed: transitions.get(row.req.req_id)?.get(stage.key)?.passed || 0,
          resolved: transitions.get(row.req.req_id)?.get(stage.key)?.total || 0,
          expected: model.estimate(row.req, stage.key, destination?.key || 'accepted'),
          benchmark: benchmark ? { target: benchmark.targetPassRate, minimum: benchmark.minPassRate } : null,
          projection: model.yieldTo(row.req, current.map(journey => ({ current: journey.current, feedback: journey.feedback || 'none', source: getNormalizedSource(journey.candidate) })), destination?.key || 'accepted'),
        } };
    });
    const startPriority = (journey: ApplicationJourney) => journey.plannedStart ? journey.plannedStart > cutoff ? 0 : 2 : 1;
    const accepted = journeys.filter(journey => journey.acceptedAt).sort((first, second) => startPriority(first) - startPriority(second) || (first.plannedStart && second.plannedStart ? first.plannedStart.getTime() - second.plannedStart.getTime() : second.acceptedAt!.getTime() - first.acceptedAt!.getTime()));
    const result = { stages, visibleStageKeys: visibleStages.map(stage => stage.key), accepted, upcomingStarts: accepted.filter(journey => journey.plannedStart && journey.plannedStart > cutoff),
      projection: reviewQueue ? undefined : model.project(row.req, journeys.filter(journey => journey.active).map(journey => ({ current: journey.current, feedback: journey.feedback || 'none', source: getNormalizedSource(journey.candidate) })), row.remaining) };
    cache.set(row.req.req_id, result);
    return result;
  };
  return Object.assign(evidenceFor, { visibleStages });
}

// Jest runs every file under __tests__; this one is a helper for openReqBuildParity.test.ts.
test('module loads', () => {});
