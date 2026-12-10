import { CandidateDisposition, CanonicalStage, EventType } from '../types/entities';
import type { Candidate, Event, Requisition } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import { normalizeStage } from './stageNormalization';
import { hiringRequisitions } from './requisitionPurpose';

export const PIPELINE_STAGES = [
  { key: CanonicalStage.APPLIED, label: 'Review' },
  { key: CanonicalStage.SCREEN, label: 'Recruiter screen' },
  { key: CanonicalStage.HM_SCREEN, label: 'HM screen' },
  { key: CanonicalStage.ONSITE, label: 'Onsite' },
  { key: CanonicalStage.FINAL, label: 'Final' },
  { key: CanonicalStage.OFFER, label: 'Offer' },
] as const;
export type PipelineStage = typeof PIPELINE_STAGES[number]['key'] | 'Other';
export const PIPELINE_COLUMNS = [...PIPELINE_STAGES, { key: 'Other' as const, label: 'Unmapped' }];
const mappingCache = new WeakMap<DashboardConfig['stageMapping']['mappings'], Map<string, CanonicalStage>>();

export function pipelineStage(raw: string | null | undefined, config: DashboardConfig): PipelineStage {
  let mappings = mappingCache.get(config.stageMapping.mappings);
  if (!mappings) {
    mappings = new Map(config.stageMapping.mappings.map(mapping => [mapping.atsStage, mapping.canonicalStage]));
    mappingCache.set(config.stageMapping.mappings, mappings);
  }
  const normalized = raw ? mappings.get(raw) || normalizeStage(raw, config.stageMapping) : null;
  if (normalized === CanonicalStage.LEAD) return CanonicalStage.APPLIED;
  return PIPELINE_STAGES.some(stage => stage.key === normalized) ? normalized as PipelineStage : 'Other';
}

export function openReqStageVisibility(requisitions: Requisition[], candidates: Candidate[], events: Event[], config: DashboardConfig, cutoff: Date) {
  const reqIds = new Set(hiringRequisitions(requisitions, config).map(req => req.req_id));
  const used = new Set<PipelineStage>();
  const mapped = new Set(config.stageMapping.mappings.map(mapping => pipelineStage(mapping.atsStage, config)));
  const validDate = (date: Date | null | undefined) => !!date && Number.isFinite(date.getTime()) && date <= cutoff;
  const record = (raw: string | null | undefined) => {
    const stage = pipelineStage(raw, config);
    if (stage !== 'Other') used.add(stage);
  };
  for (const candidate of candidates) {
    if (!reqIds.has(candidate.req_id)) continue;
    record(candidate.current_stage);
    if (candidate.disposition === CandidateDisposition.Active && !validDate(candidate.offer_accepted_at) && pipelineStage(candidate.current_stage, config) === 'Other') used.add('Other');
    const dates: [PipelineStage, Date | null | undefined][] = [
      [CanonicalStage.APPLIED, candidate.applied_at], [CanonicalStage.SCREEN, candidate.stage_timestamps?.screen_at],
      [CanonicalStage.HM_SCREEN, candidate.stage_timestamps?.hm_screen_at], [CanonicalStage.ONSITE, candidate.stage_timestamps?.onsite_at],
      [CanonicalStage.FINAL, candidate.stage_timestamps?.final_at], [CanonicalStage.OFFER, candidate.offer_extended_at || candidate.offer_accepted_at],
    ];
    for (const [stage, date] of dates) if (validDate(date)) used.add(stage);
  }
  for (const event of events) {
    if (!reqIds.has(event.req_id) || !Number.isFinite(event.event_at?.getTime())) continue;
    if (event.event_type === EventType.INTERVIEW_SCHEDULED || validDate(event.event_at)) {
      record(event.from_stage);
      record(event.to_stage);
    }
  }
  const hasMappings = config.stageMapping.mappings.length > 0;
  return PIPELINE_COLUMNS.map(stage => {
    const preference = config.openReqStageVisibility?.[stage.key] || 'auto';
    const hasData = used.has(stage.key);
    const isMapped = stage.key !== 'Other' && mapped.has(stage.key);
    const visible = stage.key === 'Other'
      ? preference === 'show' || (preference !== 'hide' && hasData)
      : hasData || preference === 'show' || (preference !== 'hide' && (isMapped || !hasMappings));
    return { ...stage, preference, visible, hasData, isMapped };
  });
}
