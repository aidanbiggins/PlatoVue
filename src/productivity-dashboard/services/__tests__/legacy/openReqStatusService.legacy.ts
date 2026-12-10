// The Open Req inventory builder as it stood before the 2026-09-30
// performance pass (base 78c1927d), kept verbatim for the parity test, except
// that stage ages count calendar days (shared/calendarDays, 2026-11-01).
/* eslint-disable */
import { CandidateDisposition, CanonicalStage, EventType, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Event, Requisition } from '../../../types/entities';
import type { DashboardConfig } from '../../../types/config';
import { openReqThresholds } from '../../openReqThresholds';
import { businessDaysSince, currentOperationalStageEntry, openReqManagerIds, retainedOpenings, validOperationalDate } from '../../openReqStatusService';
import type { OpenReqRow, OperationalSignal } from '../../openReqStatusService';
import { calendarDays } from '../../../../shared/calendarDays';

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

export function buildOpenReqInventoryLegacy(requisitions: Requisition[], candidates: Candidate[], events: Event[], config: DashboardConfig, cutoff: Date, movementThreshold = openReqThresholds(config.openReqThresholds).movementBusinessDays): OpenReqRow[] {
  const candidatesByReq = new Map<string, Candidate[]>();
  const uniqueApplications = new Set<string>();
  for (const candidate of candidates) {
    const key = JSON.stringify([candidate.req_id, candidate.candidate_id]);
    if (uniqueApplications.has(key)) continue;
    uniqueApplications.add(key);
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
    const recordActivity = (at: Date | null, label: string) => { if (at && (!lastActivity || at > lastActivity.at)) lastActivity = { at, label }; };
    for (const candidate of allApplications) recordActivity(validOperationalDate(candidate.applied_at, cutoff), 'Application received');
    for (const event of reqEvents) {
      const at = validOperationalDate(event.event_at, cutoff);
      if (!at) continue;
      if (event.event_type === EventType.STAGE_CHANGE && event.from_stage && event.from_stage !== event.to_stage && event.to_stage && (!lastMovement || at > lastMovement)) lastMovement = at;
      const label = activityLabels[event.event_type];
      if (label) recordActivity(at, label);
    }
    const retained = retainedOpenings(req, cutoff);
    const openings = retained || [];
    // Mirrors the live builder's imported-req openings (CSV-only orgs, 2026-10-25).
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

// Jest runs every file under __tests__; this one is a helper for openReqBuildParity.test.ts.
test('module loads', () => {});
