import { CandidateDisposition, CanonicalStage, EventType, RequisitionStatus } from '../types/entities';
import type { Candidate, Event, Requisition } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import { openReqThresholds } from './openReqThresholds';
import { calendarDays } from '../../shared/calendarDays';

export const OPEN_REQ_INVENTORY_RULE_VERSION = 'open-req-inventory-v2';

export interface OpeningEvidence {
  id: string;
  /** The opening's own number in the ATS (a Workday-style "JR900004"), as the recruiter knows it; null when the source has none. */
  openingId?: string | null;
  state: 'open' | 'assigned' | 'closed' | 'unknown';
  openedAt: Date | null;
  /** When the ATS closed the opening (filled or not); null while open or when not recorded. */
  closedAt?: Date | null;
  applicationId: string | null;
  reason: string | null;
}

export interface OperationalSignal {
  id: string;
  title: string;
  detail: string;
  count: number | null;
  action: string;
  excessDays?: number;
  /** Stage-aging findings only: the comparison behind the sentence and the applications it counted. */
  stageAging?: StageAgingEvidence;
}

/**
 * What a stage-aging finding compared, carried beside its sentence so a chart
 * can draw it and every application can open its row.
 */
export interface StageAgingEvidence {
  /** The recorded stage name, as on the row's stage list. */
  stage: string;
  medianAge: number;
  oldestAge: number | null;
  /** The historical median for this stage and cohort, in days. */
  usualDays: number;
  /** The investigation ratio the finding was raised against (configurable, default 1.5). */
  ratio: number;
  cohort: string;
  sampleSize: number;
  periodStart: string;
  periodEnd: string;
  /**
   * Each application waiting in the stage: its position in the row's
   * `applications`, whole days in the stage at the cutoff, and the stage entry
   * (ISO). Null age and entry when unknown, never zero. Absent when the build
   * had no event history to read the entries from.
   */
  applications?: { index: number; age: number | null; enteredAt: string | null }[];
}

export function isOperationalSignal(signal: OperationalSignal): boolean {
  return signal.id === 'no-movement' || signal.id.startsWith('stage-aging:');
}

export interface OpenReqRow {
  req: Requisition;
  openings: OpeningEvidence[];
  remaining: number | null;
  capacityKnown: boolean;
  applications: Candidate[];
  stages: { name: string; canonical: string; count: number; knownAgeCount: number; medianAge: number | null; oldestAge: number | null }[];
  lastMovement: Date | null;
  /** The latest recorded activity, with the application it happened on (null when the record names none). */
  lastActivity: { at: Date; label: string; candidateId?: string | null } | null;
  movementBusinessDays: number | null;
  signals: OperationalSignal[];
  condition: 'Paused' | 'Needs attention' | 'No detected issues' | 'Unable to assess';
  managerIds: string[];
  ownershipVerified: boolean;
}

export function validOperationalDate(value: unknown, cutoff: Date): Date | null {
  const date = value instanceof Date ? value : typeof value === 'string' ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) && date <= cutoff ? date : null;
}

export function businessDaysSince(start: Date, end: Date): number {
  const first = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const last = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());
  const days = Math.max(0, Math.floor((last - first) / 86400000));
  const weeks = Math.floor(days / 7);
  let count = weeks * 5;
  for (let offset = weeks * 7 + 1; offset <= days; offset++) {
    const weekday = new Date(first + offset * 86400000).getUTCDay();
    if (weekday !== 0 && weekday !== 6) count++;
  }
  return count;
}

export function verifiedGreenhouseStageVisit(event: Event, cutoff: Date): { entered: Date; exited: Date | null; current: boolean } | null {
  if (event.event_type !== EventType.STAGE_CHANGE || !event.to_stage || !event.event_id.startsWith('gh-history-')) return null;
  try {
    const metadata = JSON.parse(event.metadata_json || '{}');
    if (metadata.source !== 'greenhouse_application_stages' || typeof metadata.current !== 'boolean') return null;
    const entered = validOperationalDate(metadata.entered_at, cutoff);
    const exited = validOperationalDate(metadata.exited_at, cutoff);
    if (!entered || entered.getTime() !== event.event_at.getTime() || (metadata.exited_at !== null && !exited) || (exited && (exited < entered || metadata.current))) return null;
    return { entered, exited, current: metadata.current };
  } catch { return null; }
}

export function currentOperationalStageEntry(candidate: Candidate, events: Event[], cutoff: Date): Date | null {
  const verified = events.filter(event => event.candidate_id === candidate.candidate_id && event.req_id === candidate.req_id && verifiedGreenhouseStageVisit(event, cutoff)?.current);
  const unique = [...new Map(verified.map(event => [event.event_id, event])).values()];
  if (unique.length) return unique.length === 1 && unique[0].to_stage === candidate.current_stage ? unique[0].event_at : null;
  const transitions = events.filter(event => event.candidate_id === candidate.candidate_id && event.req_id === candidate.req_id && event.event_type === EventType.STAGE_CHANGE && event.from_stage && event.to_stage && event.from_stage !== event.to_stage && validOperationalDate(event.event_at, cutoff))
    .sort((first, second) => second.event_at.getTime() - first.event_at.getTime());
  const latest = transitions[0];
  if (latest) return latest.to_stage === candidate.current_stage ? latest.event_at : null;
  return candidate.candidate_id.startsWith('gh-app-') ? null : validOperationalDate(candidate.current_stage_entered_at, cutoff);
}

export function retainedOpenings(req: Requisition, cutoff: Date): OpeningEvidence[] | null {
  const raw = req.raw_data?.openings;
  if (!Array.isArray(raw)) return null;
  if (req.raw_data?.openings_observed === false) return null;
  if (req.req_id.startsWith('gh-job-') && raw.length === 0 && req.raw_data?.openings_observed !== true && req.openings_count !== 0) return null;
  const seen = new Set<string>();
  return raw.map((value, index) => {
    const record = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const sourceId = record.id == null ? null : String(record.id);
    const duplicate = sourceId !== null && seen.has(sourceId);
    if (sourceId) seen.add(sourceId);
    const status = typeof record.status === 'string' ? record.status.toLowerCase() : '';
    const applicationId = record.application_id == null ? null : String(record.application_id);
    const state: OpeningEvidence['state'] = duplicate || !sourceId ? 'unknown' : status === 'open' ? applicationId ? 'assigned' : 'open' : status === 'closed' ? applicationId ? 'assigned' : 'closed' : 'unknown';
    const openingNumber = typeof record.opening_id === 'number' ? String(record.opening_id) : typeof record.opening_id === 'string' ? record.opening_id.trim() : '';
    const openingId = openingNumber || null;
    return { id: sourceId && !duplicate ? sourceId : `unresolved-${index + 1}`, openingId, state,
      openedAt: validOperationalDate(record.opened_at, cutoff), closedAt: validOperationalDate(record.closed_at, cutoff), applicationId,
      reason: duplicate ? 'Duplicate opening ID' : !sourceId ? 'Missing opening ID' : typeof record.close_reason === 'string' ? record.close_reason : null,
    };
  });
}

const activityLabels: Partial<Record<EventType, string>> = {
  [EventType.STAGE_CHANGE]: 'Stage transition',
  [EventType.INTERVIEW_SCHEDULED]: 'Interview scheduled',
  [EventType.INTERVIEW_COMPLETED]: 'Interview completed',
  [EventType.FEEDBACK_SUBMITTED]: 'Feedback submitted',
  [EventType.OFFER_EXTENDED]: 'Offer extended',
  [EventType.OFFER_ACCEPTED]: 'Offer accepted',
  [EventType.OFFER_DECLINED]: 'Offer declined',
};

function median(values: number[]): number | null {
  if (!values.length) return null;
  values.sort((first, second) => first - second);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

export function openReqManagerIds(req: Requisition): { ids: string[]; verified: boolean } {
  const assigned = req.raw_data?.hiring_manager_ids;
  if (Array.isArray(assigned) && assigned.every(id => typeof id === 'string' && /^gh-hm-\d+$/.test(id))) return { ids: [...new Set(assigned as string[])], verified: true };
  return { ids: req.hiring_manager_id && !/unknown/.test(req.hiring_manager_id) ? [req.hiring_manager_id] : [], verified: !req.req_id.startsWith('gh-job-') };
}

export function buildOpenReqInventory(requisitions: Requisition[], candidates: Candidate[], events: Event[], config: DashboardConfig, cutoff: Date, movementThreshold = openReqThresholds(config.openReqThresholds).movementBusinessDays): OpenReqRow[] {
  const candidatesByReq = new Map<string, Candidate[]>();
  // Applications seen, per requisition: a lookup, not a JSON key per candidate.
  const uniqueApplications = new Map<string, Set<string>>();
  for (const candidate of candidates) {
    let seen = uniqueApplications.get(candidate.req_id);
    if (!seen) { seen = new Set(); uniqueApplications.set(candidate.req_id, seen); }
    if (seen.has(candidate.candidate_id)) continue;
    seen.add(candidate.candidate_id);
    const bucket = candidatesByReq.get(candidate.req_id) || [];
    bucket.push(candidate); candidatesByReq.set(candidate.req_id, bucket);
  }
  const eventsByReq = new Map<string, Event[]>();
  const seenEvents = new Set<string>();
  for (const event of events) {
    if (seenEvents.has(event.event_id)) continue;
    seenEvents.add(event.event_id);
    const bucket = eventsByReq.get(event.req_id) || [];
    bucket.push(event); eventsByReq.set(event.req_id, bucket);
  }
  const seenReqs = new Set<string>();
  const stageMap = new Map(config.stageMapping.mappings.map(mapping => [mapping.atsStage, mapping.canonicalStage]));
  return requisitions.filter(req => {
    if (seenReqs.has(req.req_id) || ![RequisitionStatus.Open, RequisitionStatus.OnHold].includes(req.status) || req.raw_status?.toLowerCase() === 'draft') return false;
    seenReqs.add(req.req_id); return true;
  }).map(req => {
    const allApplications = candidatesByReq.get(req.req_id) || [];
    const reqEvents = eventsByReq.get(req.req_id) || [];
    const eventsByApplication = new Map<string, Event[]>();
    for (const event of reqEvents) {
      const bucket = eventsByApplication.get(event.candidate_id) || [];
      bucket.push(event); eventsByApplication.set(event.candidate_id, bucket);
    }
    const entryFor = (candidate: Candidate) => currentOperationalStageEntry(candidate, eventsByApplication.get(candidate.candidate_id) || [], cutoff);
    const applications = allApplications.filter(candidate => candidate.disposition === CandidateDisposition.Active && !validOperationalDate(candidate.offer_accepted_at, cutoff));
    const stages = new Map<string, { canonical: string; applications: Candidate[] }>();
    for (const candidate of applications) {
      const native = candidate.current_stage || 'Unknown stage';
      const bucket = stages.get(native) || { canonical: stageMap.get(native) || (Object.values(CanonicalStage).includes(native as CanonicalStage) ? native : 'Unmapped'), applications: [] };
      bucket.applications.push(candidate); stages.set(native, bucket);
    }
    const stageRows = [...stages].map(([name, bucket]) => {
      const ages = bucket.applications.map(entryFor).filter((date): date is Date => date !== null).map(date => calendarDays(cutoff, date));
      return { name, canonical: bucket.canonical, count: bucket.applications.length, knownAgeCount: ages.length, medianAge: median(ages), oldestAge: ages.length ? ages.reduce((maximum, age) => Math.max(maximum, age), 0) : null };
    });
    let lastMovement: Date | null = null;
    let lastActivity: OpenReqRow['lastActivity'] = null;
    const recordActivity = (at: Date | null, label: string, candidateId: string | null) => { if (at && (!lastActivity || at > lastActivity.at)) lastActivity = { at, label, candidateId }; };
    for (const candidate of allApplications) recordActivity(validOperationalDate(candidate.applied_at, cutoff), 'Application received', candidate.candidate_id);
    for (const event of reqEvents) {
      const at = validOperationalDate(event.event_at, cutoff);
      if (!at) continue;
      if (event.event_type === EventType.STAGE_CHANGE && event.from_stage && event.from_stage !== event.to_stage && event.to_stage && (!lastMovement || at > lastMovement)) lastMovement = at;
      const label = activityLabels[event.event_type];
      if (label) recordActivity(at, label, event.candidate_id || null);
    }
    const retained = retainedOpenings(req, cutoff);
    const openings = retained || [];
    // An imported req has no opening records; its file may say how many
    // openings are still open (raw_data.open_openings), which is the count.
    const imported = !req.req_id.startsWith('gh-job-') && retained === null;
    const importedOpen = imported && typeof req.raw_data?.open_openings === 'number' ? req.raw_data.open_openings as number : null;
    const capacityMatches = !req.req_id.startsWith('gh-job-') || req.openings_count == null || req.openings_count === openings.length;
    const capacityKnown = importedOpen !== null || (retained !== null && capacityMatches && openings.every(opening => opening.state !== 'unknown'));
    const remaining = importedOpen !== null ? importedOpen : capacityKnown ? openings.filter(opening => opening.state === 'open').length : null;
    const openingDates = openings.filter(opening => opening.state === 'open').map(opening => opening.openedAt).filter((date): date is Date => date !== null);
    const origin = lastMovement || (openingDates.length ? new Date(Math.min(...openingDates.map(date => date.getTime()))) : null);
    const movementBusinessDays = origin ? businessDaysSince(origin, cutoff) : null;
    const ownership = openReqManagerIds(req);
    const signals: OperationalSignal[] = [];
    if (!capacityKnown && imported) signals.push({ id: 'capacity-unresolved', title: 'Openings still open are not recorded', detail: 'The imported jobs file does not say how many openings on this req are still to fill, so remaining demand is unknown.', count: null, action: 'Add an Openings remaining column to the jobs file and import it again.' });
    else if (!capacityKnown) signals.push({ id: 'capacity-unresolved', title: 'Opening count needs reconciliation', detail: 'Opening evidence is missing, duplicated, unsupported or inconsistent with the Greenhouse record count. Legacy empty arrays without source confirmation do not establish zero demand. Reported capacity is not outstanding demand.', count: null, action: 'Review opening records in the source ATS and refresh the retained evidence.' });
    if (!ownership.ids.length || !ownership.verified) signals.push({ id: 'ownership-unverified', title: 'Hiring-manager assignment needs verification', detail: 'Legacy Greenhouse ownership can contain a recruiter fallback. It is not proof of reporting-chain membership.', count: null, action: 'Refresh verified hiring-team assignments before using full organization scope.' });
    const movementCoverageKnown = !req.req_id.startsWith('gh-job-');
    if (!movementCoverageKnown) signals.push({ id: 'movement-history-partial', title: 'Stage-movement coverage is incomplete', detail: 'The Greenhouse integration retains first observations rather than a complete transition log. Missing recorded movement does not establish inactivity, so this check cannot raise a stalled-work alert.', count: null, action: 'Check the current application journeys in Greenhouse. Other recorded activity is shown separately.' });
    if (movementCoverageKnown && req.status !== RequisitionStatus.OnHold && movementBusinessDays !== null && movementBusinessDays >= movementThreshold) signals.push({ id: 'no-movement', title: 'No recorded stage movement', detail: `${movementBusinessDays} weekday business days since ${lastMovement ? 'the last recorded transition' : 'the earliest current opening date'}. Investigation threshold: ${movementThreshold}; UTC weekdays, no holiday adjustment. Other activity is shown separately.`, count: applications.length, action: 'Review active applications and agree the next step with the hiring team. This does not establish fault.' });
    const missingAges = applications.filter(candidate => !entryFor(candidate)).length;
    if (missingAges) signals.push({ id: 'stage-age-missing', title: 'Some stage ages are unknown', detail: 'A verified current-stage entry is missing, inconsistent or in the future. Greenhouse last-activity time and earliest interview-derived stage observations do not establish the latest entry into a repeated stage.', count: missingAges, action: 'Review stage-history coverage before interpreting aging.' });
    const unmapped = stageRows.filter(stage => stage.canonical === 'Unmapped').reduce((sum, stage) => sum + stage.count, 0);
    if (unmapped) signals.push({ id: 'stage-unmapped', title: 'Unmapped pipeline stages', detail: 'These applications remain in pipeline totals but are not assigned to a guessed canonical stage.', count: unmapped, action: 'Ask an administrator to review stage mapping.' });
    const condition = req.status === RequisitionStatus.OnHold ? 'Paused' : signals.some(signal => signal.id === 'no-movement') ? 'Needs attention' : signals.length || movementBusinessDays === null ? 'Unable to assess' : 'No detected issues';
    return { req, openings, remaining, capacityKnown, applications, stages: stageRows, lastMovement, lastActivity, movementBusinessDays, signals, condition, managerIds: ownership.ids, ownershipVerified: ownership.verified };
  });
}
