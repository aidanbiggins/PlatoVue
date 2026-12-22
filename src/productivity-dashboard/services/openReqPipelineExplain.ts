/**
 * openReqPipelineExplain — what each mark on a role's pipeline row means, with
 * the rows behind it.
 *
 * The stage boxes on Open Req Status (and in the role drawer and on the role
 * page) carry four marks besides the count: "N stale", "N upcoming
 * interviews", the pass-through line to the next stage, and a stage gap. Each
 * opens the shared evidence drawer. These builders say, in words, how the mark
 * was produced and list the applications it was counted from. They read only
 * what `buildOpenReqPipelineEvidence` already decided (the same lists, the
 * same counts, the same estimates) and compute nothing that changes a number:
 * a section's rows are the ones the mark counted.
 *
 * Terminology: the company rejects; candidates withdraw and decline offers.
 */

import type { Candidate, Event, Requisition } from '../types/entities';
import { CandidateDisposition } from '../types/entities';
import type { EarlierInterviewFacts, EvidenceRequest, EvidenceRow, EvidenceSectionSpec, InterviewEvidenceFacts } from '../types/evidence';
import { evidenceRowOf, type EvidenceLookup } from './evidenceRows';
import { PIPELINE_STAGES, pipelineTransitionOutlook, pipelineTransitionRate } from './openReqPipelineEvidence';
import type { ApplicationJourney, PipelineStage, ReqPipelineEvidence, StageEvidence, StageSignal } from './openReqPipelineEvidence';
import type { ProjectionEstimate } from './openReqProjection';
import { CALENDAR_STAGE_LABEL, bookedKitsOf, classifyInterviewSittings, isHeldStatus, type SittingRuleOptions } from './interviewCalendarService';

/** What a mark's drawer shows: everything but the page-specific summary and actions. */
export type MarkExplanation = Pick<EvidenceRequest, 'title' | 'description' | 'sections' | 'note'>;

const oneDecimal = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 1 });
const dayCount = (value: number) => `${oneDecimal(value)} ${value === 1 ? 'day' : 'days'}`;
const shortDate = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const percent = (rate: number) => `${Math.round(rate * 100)}%`;
const counted = (count: number, one: string, many: string) => `${count.toLocaleString()} ${count === 1 ? one : many}`;
const stageLabel = (key: string) => PIPELINE_STAGES.find(stage => stage.key === key)?.label ?? key;
const stageKeyOf = (label: string): PipelineStage | null => PIPELINE_STAGES.find(stage => stage.label === label)?.key ?? null;

/**
 * The stage as the row names it, with the ATS's own stage name when that is
 * what the history was matched on and it reads differently.
 */
function recordedStage(stage: StageEvidence, candidate: Candidate): string {
  const raw = candidate.current_stage;
  return raw && raw !== stage.key && raw.toLowerCase() !== stage.label.toLowerCase() ? `${stage.label} (${raw})` : stage.label;
}

const withRole = (roleTitle?: string) => (roleTitle ? ` for ${roleTitle}` : '');

// ---------------------------------------------------------------------------
// Stale

/**
 * "N stale": the applications in a stage whose verified stage age is past the
 * historical median × the workspace multiplier, with no future interview
 * booked. Each row says its age, the usual time, the cohort it came from and
 * the line it crossed. The applications the rule could not judge, and the
 * ones a booked interview kept out, are listed after it.
 */
export function staleExplanation(stage: StageEvidence, evidence: ReqPipelineEvidence, lookup: EvidenceLookup, roleTitle?: string): MarkExplanation {
  const ratio = evidence.staleRatio ?? null;
  const usual = (journey: ApplicationJourney) => journey.stageBaseline && journey.stageBaseline.medianDays > 0 ? journey.stageBaseline : null;
  const line = (journey: ApplicationJourney) => {
    const baseline = usual(journey);
    if (!baseline || journey.ageDays === null) return null;
    return { baseline, threshold: ratio === null ? null : baseline.medianDays * ratio };
  };
  const why = (journey: ApplicationJourney, tail = '') => {
    const found = line(journey)!;
    return `In ${recordedStage(stage, journey.candidate)} ${dayCount(journey.ageDays!)}; usual ${dayCount(found.baseline.medianDays)} (${found.baseline.cohort}, ${counted(found.baseline.sampleSize, 'completed stay', 'completed stays')}); ${found.threshold === null ? 'flagged past the workspace multiplier' : `flagged past ${oneDecimal(ratio!)}× = ${dayCount(found.threshold)}`}${tail}`;
  };
  const row = (journey: ApplicationJourney, reason: string, measured = true): EvidenceRow => ({
    ...evidenceRowOf(journey.candidate, lookup, { at: journey.stageEnteredAt ?? null, stage: stage.label, reason }),
    ...(measured && journey.ageDays !== null ? { measure: { value: journey.ageDays, text: dayCount(journey.ageDays) } } : {}),
  });
  const stale = stage.stale;
  // Past the line but not flagged: a future interview is booked.
  const booked = stage.current.filter(journey => {
    const found = line(journey);
    return found && found.threshold !== null && journey.nextInterview && journey.ageDays! > found.threshold;
  });
  const unverified = stage.current.filter(journey => journey.ageDays === null);
  const noHistory = stage.current.filter(journey => journey.ageDays !== null && !usual(journey));
  const notJudged = unverified.length + noHistory.length;
  const sections: EvidenceSectionSpec[] = [
    { key: 'stale', label: 'Stale', dateHeader: 'Entered stage', shape: 'rule', measureHeader: 'Days in stage', rows: stale.map(journey => row(journey, why(journey))) },
    ...(booked.length ? [{ key: 'booked', label: 'Past the line, interview booked', dateHeader: 'Entered stage', shape: 'rule' as const, measureHeader: 'Days in stage',
      rows: booked.map(journey => row(journey, why(journey, `; not flagged: interview booked ${shortDate(journey.nextInterview!.at)}`))) }] : []),
    ...(unverified.length ? [{ key: 'unverified', label: 'Cannot be judged: entry date not verified', dateHeader: 'First seen in stage', shape: 'rule' as const,
      rows: unverified.map(journey => ({ ...row(journey, journey.observedAgeDays !== null
        ? `First seen in ${stage.label} ${dayCount(journey.observedAgeDays)} ago; the date this visit began is not verified`
        : `No verified date for entering ${stage.label}`, false), at: journey.reached.get(stage.key)?.first ?? null })) }] : []),
    ...(noHistory.length ? [{ key: 'no-history', label: 'Cannot be judged: no usual time', dateHeader: 'Entered stage', shape: 'rule' as const, measureHeader: 'Days in stage',
      rows: noHistory.map(journey => row(journey, `In ${recordedStage(stage, journey.candidate)} ${dayCount(journey.ageDays!)}; fewer than 30 completed stays in this stage's history, so there is no usual time to compare with`)) }] : []),
  ];
  const ratioText = ratio === null ? 'the workspace multiplier' : `${oneDecimal(ratio)}×`;
  const judged = notJudged
    ? ` ${notJudged.toLocaleString()} of ${counted(stage.current.length, 'current application', 'current applications')} cannot be judged: ${[unverified.length ? `${unverified.length.toLocaleString()} without a verified stage-entry date` : '', noHistory.length ? `${noHistory.length.toLocaleString()} without a usual time to compare with` : ''].filter(Boolean).join(' and ')}.`
    : '';
  return {
    title: `${stage.label} · ${stale.length.toLocaleString()} stale`,
    description: `${stale.length.toLocaleString()} of ${counted(stage.current.length, 'application', 'applications')} in ${stage.label}${withRole(roleTitle)} ${stale.length === 1 ? 'has' : 'have'} waited longer than ${ratioText} the usual time for their recorded stage, with no future interview booked.${booked.length ? ` ${counted(booked.length, 'more is', 'more are')} past that line but ${booked.length === 1 ? 'has' : 'have'} an interview booked, so ${booked.length === 1 ? 'it is' : 'they are'} not flagged.` : ''}${judged}`,
    sections,
    note: `Usual time: the median of completed stays in the same recorded stage over the past year, for roles with this function and level when 30 or more exist, else this function, else the whole company. ${ratioText} is your workspace's stale threshold (Settings). Days are calendar days.`,
  };
}

// ---------------------------------------------------------------------------
// Upcoming interviews

function parseMeta(event: Event): Record<string, unknown> {
  try { const value = JSON.parse(event.metadata_json || '{}'); return value && typeof value === 'object' ? value : {}; } catch { return {}; }
}

/**
 * "N upcoming interviews": the current applications with a future interview
 * recorded in this or a later stage, exactly the ones the count holds. Each
 * row is the booked slot as the interview calendar reads it (the interview's
 * name, panel, start and end) and the interviews held earlier on the
 * application, with every panelist's overall recommendation, or that the
 * scorecard was not filed. A slot the calendar cannot place on a stage is
 * still listed, from its own record. `rules` is the org's held rule
 * (countScorecardOnly: config.countScorecardOnlyInterviews ?? true), so the
 * earlier interviews listed are the ones every held count includes.
 */
export function upcomingInterviewExplanation(stage: StageEvidence, lookup: EvidenceLookup, events: readonly Event[], now: Date, roleTitle?: string, rules: SittingRuleOptions = {}): MarkExplanation {
  const journeys = stage.current.filter(journey => journey.nextInterview);
  const keyOf = (candidateId: string, reqId: string) => `${reqId}\u0000${candidateId}`;
  const wanted = new Map(journeys.map(journey => [keyOf(journey.candidate.candidate_id, journey.candidate.req_id), [] as Event[]]));
  for (const event of events) wanted.get(keyOf(event.candidate_id, event.req_id))?.push(event);
  // Each candidate is classified on their own events: kits ever booked come
  // from every event given (or the caller's store set), never one candidate's.
  const candidateRules: SittingRuleOptions = { ...rules, bookedKits: rules.bookedKits ?? bookedKitsOf(events) };
  const nameOf = (id: string) => lookup.userNameById.get(id) ?? null;
  const rows = journeys.map(journey => {
    const next = journey.nextInterview!;
    const own = wanted.get(keyOf(journey.candidate.candidate_id, journey.candidate.req_id)) ?? [];
    const { sittings } = classifyInterviewSittings(own, () => journey.candidate, now, undefined, candidateRules);
    const sitting = next.eventId ? sittings.find(item => item.event.event_id === next.eventId) : undefined;
    let startedAt = next.at;
    let interview: InterviewEvidenceFacts;
    if (sitting) {
      startedAt = sitting.startedAt;
      interview = { stage: CALENDAR_STAGE_LABEL[sitting.stage], kits: sitting.kit ? [sitting.kit] : [], interviewers: sitting.interviewerIds.map(nameOf), endsAt: sitting.endedAt, status: 'Booked' };
    } else {
      // Not a stage the calendar places: read the slot from its own record.
      const record = next.eventId ? own.find(event => event.event_id === next.eventId) : undefined;
      const meta = record ? parseMeta(record) : {};
      const ended = typeof meta.ended_at === 'string' ? new Date(meta.ended_at) : null;
      interview = {
        stage: stageLabel(next.stage),
        kits: typeof meta.interview_name === 'string' && meta.interview_name.trim() ? [meta.interview_name.trim()] : [],
        interviewers: Array.isArray(meta.interviewer_ids) ? (meta.interviewer_ids as unknown[]).filter((id): id is string => typeof id === 'string').map(nameOf) : [],
        endsAt: ended && Number.isFinite(ended.getTime()) ? ended : null,
        status: 'Booked',
      };
    }
    const earlierInterviews: EarlierInterviewFacts[] = sittings
      .filter(item => isHeldStatus(item.status) && item.startedAt < startedAt)
      .sort((first, second) => first.startedAt.getTime() - second.startedAt.getTime())
      .map(item => ({
        name: item.kit ?? CALENDAR_STAGE_LABEL[item.stage],
        stage: CALENDAR_STAGE_LABEL[item.stage],
        startedAt: item.startedAt,
        recorded: item.status === 'recorded',
        scorecards: item.interviewerIds.map(id => {
          const card = item.scorecards?.get(id) ?? null;
          return { interviewer: nameOf(id), filed: !!card, recommendation: card?.recommendation ?? null };
        }),
      }));
    return { ...evidenceRowOf(journey.candidate, lookup, { at: startedAt, stage: stage.label }), interview, earlierInterviews };
  });
  return {
    title: `${stage.label} · ${counted(rows.length, 'upcoming interview', 'upcoming interviews')}`,
    description: `${rows.length.toLocaleString()} of ${counted(stage.current.length, 'application', 'applications')} in ${stage.label}${withRole(roleTitle)} ${rows.length === 1 ? 'has' : 'have'} a future interview recorded in this or a later stage. Times are the slot the ATS recorded, in your time zone. Earlier interviews are the ones held on the same application, with each interviewer's overall recommendation.`,
    sections: [{ key: 'upcoming', label: 'Upcoming interviews', dateHeader: 'When', shape: 'upcomingInterview', rows }],
    note: 'A scorecard not filed is said so; nothing is inferred from it. Interviews that did not happen are not listed. The others in this stage have no future interview recorded, which does not mean they are ready to move on.',
  };
}

// ---------------------------------------------------------------------------
// Estimates: whose history a chance comes from

const COHORT_WORDS: Record<string, string> = {
  'profile-location': 'function, job family, level and location',
  profile: 'function, job family and level',
  'role-location': 'function, level and location',
  role: 'function and level',
  'function-location': 'function and location',
  function: 'function',
};

/**
 * Who an estimate learned from, in words: "Other roles with the same function
 * and level (Engineering · L3), source-matched, 41 of 120 completed
 * applications". The cohort is one of the role's own, so its values are read
 * from the role; the model's lower-cased key is the fallback.
 */
export function estimateCohortLabel(estimate: ProjectionEstimate, req?: Requisition): string {
  return `${estimateCohortName(estimate, req)}, ${estimate.passed.toLocaleString()} of ${counted(estimate.total, 'completed application', 'completed applications')}`;
}

/** The cohort part of `estimateCohortLabel`, without the counts. */
function estimateCohortName(estimate: ProjectionEstimate, req?: Requisition): string {
  let parts: unknown[] = [];
  try { parts = JSON.parse(estimate.key); } catch { parts = []; }
  const cohort = String(parts[0] ?? estimate.cohort);
  const kind = cohort.includes(':') ? cohort.slice(0, cohort.indexOf(':')) : cohort;
  const location = req ? [req.location_region, req.location_city, req.location_type].filter(Boolean).join(' / ') : '';
  const fromReq = req ? ({
    'profile-location': [req.function, req.job_family, req.level, location],
    profile: [req.function, req.job_family, req.level],
    'role-location': [req.function, req.level, location],
    role: [req.function, req.level],
    'function-location': [req.function, location],
    function: [req.function],
  } as Record<string, unknown[]>)[kind] : undefined;
  let fallback: unknown[] = [];
  if (!fromReq && cohort.includes(':')) {
    const body = cohort.slice(cohort.indexOf(':') + 1);
    try { const parsed = JSON.parse(body); fallback = Array.isArray(parsed) ? parsed : [parsed]; } catch { fallback = [body]; }
  }
  const values = (fromReq ?? fallback).filter(value => value !== null && value !== undefined && value !== '').join(' · ');
  const who = kind === 'company' || !COHORT_WORDS[kind] ? 'All other roles in the workspace' : `Other roles with the same ${COHORT_WORDS[kind]}${values ? ` (${values})` : ''}`;
  const matched = [estimate.source && parts[4] ? `source-matched (${String(parts[4])})` : '', estimate.feedback && parts[3] ? `feedback-matched (${String(parts[3])} feedback)` : ''].filter(Boolean);
  return `${who}${matched.length ? `, ${matched.join(', ')}` : ''}`;
}

/** The people in a stage now, each with their own historical chance of reaching the next stage. */
function chanceRows(from: StageEvidence, lookup: EvidenceLookup, destination: string, req?: Requisition): EvidenceRow[] {
  const estimates = from.transition?.projection?.estimates;
  return from.current.map((journey, index) => {
    const estimate = estimates?.[index] ?? null;
    return {
      ...evidenceRowOf(journey.candidate, lookup, {
        at: journey.stageEnteredAt ?? journey.reached.get(from.key)?.first ?? null,
        stage: from.label,
        reason: estimate ? estimateCohortLabel(estimate, req) : `Not enough history to estimate a chance of reaching ${destination}`,
      }),
      measure: estimate ? { value: estimate.rate, text: percent(estimate.rate) } : { value: null, text: '—' },
    };
  });
}

// ---------------------------------------------------------------------------
// Pass-through line

function exitWords(candidate: Candidate): string {
  const valid = (date: Date | null | undefined) => (date && Number.isFinite(date.getTime()) ? ` ${shortDate(date)}` : '');
  if (candidate.offer_declined_at) return `Declined the offer${valid(candidate.offer_declined_at)}`;
  if (candidate.disposition === CandidateDisposition.Rejected) return `Rejected${valid(candidate.rejected_at)}${candidate.rejection_reason ? ` (${candidate.rejection_reason})` : ''}`;
  if (candidate.disposition === CandidateDisposition.Withdrawn) return `Withdrew${valid(candidate.withdrawn_at)}`;
  return `Closed (${String(candidate.disposition).toLowerCase()})`;
}

export interface TransitionExplanation extends MarkExplanation {
  /** The explanation, one statement per line: the rate, what it leaves out, where it comes from, its colour, and the ≈ figure. */
  lines: string[];
}

/**
 * The line under a box: the pass-through rate to the next stage on screen.
 * Says exactly what `pipelineTransitionRate` and `pipelineTransitionOutlook`
 * computed, with every count opening its applications.
 *
 * Own history (no "Exp"): reached ÷ resolved, where resolved is every
 * application with a dated visit to this stage that then reached any later
 * stage, accepted an offer, or closed after the visit. One that moved past
 * the next stage without a recorded visit there counts as reached (owner
 * decision 2026-10-05). Applications still waiting here are left out.
 *
 * "Exp" (no resolved applications on this role yet): the average of the
 * people here now, each with their own historical chance; with no one here,
 * the role's cohort history. A chance is (passed + 1) ÷ (total + 2) over at
 * least 30 completed applications on other roles.
 */
export function transitionExplanation(stage: StageEvidence, lookup: EvidenceLookup, req?: Requisition, roleTitle?: string): TransitionExplanation | null {
  const transition = stage.transition;
  if (!transition) return null;
  const destination = transition.destination;
  const accepted = destination === 'Accepted';
  const destinationKey = accepted ? null : stageKeyOf(destination);
  const reachWords = accepted ? 'accepted an offer' : `reached ${destination} or a later stage`;
  const rate = pipelineTransitionRate(stage);
  const outlook = pipelineTransitionOutlook(stage);
  const entered = (journey: ApplicationJourney) => journey.reached.get(stage.key)?.first ?? null;
  const outcome = (journey: ApplicationJourney) => journey.transitionOutcomes?.get(stage.key);
  const reached = stage.ever.filter(journey => outcome(journey) === 'reached');
  const skipped = stage.ever.filter(journey => outcome(journey) === 'skipped');
  const exited = stage.ever.filter(journey => outcome(journey) === 'exited');
  const waiting = stage.ever.filter(journey => !outcome(journey) && journey.active && journey.current === stage.key);
  const missing = stage.ever.filter(journey => !outcome(journey) && !(journey.active && journey.current === stage.key));
  const row = (journey: ApplicationJourney, at: Date | null, reason: string) => evidenceRowOf(journey.candidate, lookup, { at, stage: stage.label, reason });
  const firstLater = (journey: ApplicationJourney) => {
    const since = entered(journey);
    let best: { key: PipelineStage; at: Date } | null = null;
    const rank = (key: PipelineStage) => PIPELINE_STAGES.findIndex(item => item.key === key);
    for (const [key, visit] of journey.reached) {
      if (rank(key) <= rank(stage.key) || !visit.first || (since && visit.first < since)) continue;
      if (!best || visit.first < best.at) best = { key, at: visit.first };
    }
    return best;
  };
  const sections: EvidenceSectionSpec[] = [
    { key: 'reached', label: accepted ? 'Accepted an offer' : `Reached ${destination}`, dateHeader: `Entered ${stage.label}`, shape: 'rule', rows: reached.map(journey => {
      const at = accepted ? journey.acceptedAt : destinationKey ? journey.reached.get(destinationKey)?.first ?? null : null;
      return row(journey, entered(journey), at ? `${accepted ? 'Accepted an offer' : `Reached ${destination}`} ${shortDate(at)}` : reachWords);
    }) },
    { key: 'skipped', label: `Moved past ${destination} (counted as reached)`, dateHeader: `Entered ${stage.label}`, shape: 'rule', rows: skipped.map(journey => {
      const later = firstLater(journey);
      return row(journey, entered(journey), later ? `Went on to ${stageLabel(later.key)} ${shortDate(later.at)} with no recorded ${destination} visit` : journey.acceptedAt ? `Accepted an offer ${shortDate(journey.acceptedAt)} with no recorded ${destination} visit` : `Moved on with no recorded ${destination} visit`);
    }) },
    { key: 'exited', label: `Exited before ${destination}`, dateHeader: `Entered ${stage.label}`, shape: 'rule', rows: exited.map(journey => row(journey, entered(journey), exitWords(journey.candidate))) },
    { key: 'waiting', label: `Still in ${stage.label}, not counted`, dateHeader: `Entered ${stage.label}`, shape: 'rule', rows: waiting.map(journey => row(journey, journey.stageEnteredAt ?? entered(journey),
      journey.ageDays !== null ? `In ${stage.label} ${dayCount(journey.ageDays)}; no outcome yet` : 'In this stage now; no outcome yet')) },
    { key: 'missing', label: 'Not counted: dates missing', dateHeader: `Entered ${stage.label}`, shape: 'rule', rows: missing.map(journey => row(journey, entered(journey),
      !entered(journey) ? `No dated entry to ${stage.label}` : `No dated outcome after ${stage.label}`)) },
  ];
  const lines: string[] = [];
  const resolved = transition.resolved;
  const projection = transition.projection;
  if (resolved) {
    lines.push(`${transition.observed.toLocaleString()} of ${counted(resolved, 'resolved application', 'resolved applications')} that entered ${stage.label} ${reachWords} = ${rate.label}. This role's own history.`);
    if (!accepted) lines.push(`${skipped.length ? `Moving past ${destination} with no recorded visit there counts as reaching it: ${skipped.length.toLocaleString()} did. ` : ''}${counted(exited.length, 'application', 'applications')} exited first.`);
    else lines.push(`${counted(exited.length, 'application', 'applications')} exited before an accepted offer.`);
    // The comparison the role detail's next-stage line shows beside the rate ("other roles 15%").
    if (transition.expected) lines.push(`Other roles: ${percent(transition.expected.rate)}. ${estimateCohortLabel(transition.expected, req)} ${reachWords}, smoothed as (${transition.expected.passed.toLocaleString()} + 1) ÷ (${transition.expected.total.toLocaleString()} + 2).`);
  } else if (rate.expected && stage.current.length > 0 && projection && projection.expected !== null) {
    const groups = new Map<string, number>();
    for (const estimate of projection.estimates ?? []) {
      if (!estimate) continue;
      const name = estimateCohortName(estimate, req);
      groups.set(name, (groups.get(name) ?? 0) + 1);
    }
    lines.push(`Exp: no application on this role has resolved from ${stage.label} yet, so ${rate.label} is an estimate from other roles' history: the average of the ${counted(stage.current.length, 'person', 'people')} in ${stage.label} now, each with their own historical chance of reaching ${destination} (≈${outlook.label} ÷ ${stage.current.length.toLocaleString()}).`);
    if (groups.size) lines.push(`Their history: ${[...groups].map(([label, count]) => `${count.toLocaleString()} from ${label.charAt(0).toLowerCase()}${label.slice(1)}`).join('; ')}. Each chance is (passed + 1) ÷ (completed + 2) over at least 30 completed applications, this role excluded.`);
  } else if (rate.expected && transition.expected) {
    const estimate = transition.expected;
    lines.push(`Exp: no application on this role has resolved from ${stage.label} yet and no one is in it now, so ${rate.label} comes from other roles' history: ${estimateCohortLabel(estimate, req)} ${reachWords}, smoothed as (${estimate.passed.toLocaleString()} + 1) ÷ (${estimate.total.toLocaleString()} + 2).`);
  } else {
    lines.push(stage.current.length > 0 && projection
      ? `No rate yet: no application on this role has resolved from ${stage.label}, and only ${projection.modeled.toLocaleString()} of the ${counted(stage.current.length, 'person', 'people')} here match enough history (30 completed applications in a cohort); an estimate needs all of them.`
      : `No rate yet: no application on this role has resolved from ${stage.label}, and fewer than 30 completed applications on other roles share a cohort with it.`);
  }
  if (waiting.length || missing.length) lines.push(`Not counted: ${counted(waiting.length, 'application', 'applications')} still in ${stage.label} with no outcome yet${missing.length ? `, and ${missing.length.toLocaleString()} with no dated entry or outcome` : ''}.`);
  // The colour verdict, as pipelineTransitionOutlook gives it.
  const benchmark = transition.benchmark;
  if (rate.label === '—') lines.push('Not coloured: there is no rate.');
  else if (!resolved) lines.push('Not coloured: an estimate is never graded against a target.');
  else if (outlook.tone === 'neutral') lines.push('Not coloured: no pass-through target applies to this step.');
  else lines.push(`${outlook.tone === 'success' ? 'Green' : outlook.tone === 'warning' ? 'Amber' : 'Red'}: ${rate.label} is ${outlook.tone === 'success' ? `at or above the ${percent(benchmark!.target)} target` : outlook.tone === 'warning' ? `below the ${percent(benchmark!.target)} target, at or above the ${percent(benchmark!.minimum)} minimum` : `below the ${percent(benchmark!.minimum)} minimum`} (pipeline benchmarks in Settings).`);
  // The ≈ figure under the line.
  if (stage.current.length > 0) {
    if (projection) {
      lines.push(outlook.expected === null
        ? `No ≈ figure: ${projection.modeled.toLocaleString()} of ${counted(projection.total, 'person', 'people')} here could be matched to enough history.`
        : `≈${outlook.label} expected at ${accepted ? 'an accepted offer' : destination}: each of the ${counted(stage.current.length, 'person', 'people')} here has their own historical chance of getting there, and the chances add up to ${outlook.label} (${projection.sourceModeled.toLocaleString()} matched on source, ${projection.feedbackModeled.toLocaleString()} on interview feedback)${resolved ? `. It is not ${stage.current.length.toLocaleString()} × the ${rate.label} above` : ''}. Future sourcing and people already further along are not included.`);
    } else if (outlook.expected !== null) {
      lines.push(`≈${outlook.label} expected at ${destination}: ${stage.current.length.toLocaleString()} here × ${rate.label}.`);
    }
    if (projection?.estimates) sections.push({ key: 'expected', label: `Chance of reaching ${destination}`, dateHeader: `Entered ${stage.label}`, shape: 'rule', measureHeader: 'Chance', rows: chanceRows(stage, lookup, destination, req) });
  }
  const shown = sections.filter(section => section.rows.length > 0);
  return {
    title: `${stage.label} → ${destination} · ${rate.label === '—' ? 'no rate yet' : `${rate.label}${rate.expected ? ' expected' : ''}`}`,
    description: `How the pass-through rate from ${stage.label} to ${destination}${withRole(roleTitle)} is worked out, and the applications behind each count.`,
    lines,
    sections: shown,
    note: 'Counts are applications on this role, not people. Dates are the first recorded visit to each stage.',
  };
}

// ---------------------------------------------------------------------------
// Stage gap

/**
 * The stage gap rule (owner decision 2026-10-05): an empty stage is a gap when
 * fewer than one person is expected to arrive from the stage before it. The
 * drawer lists the people in that stage, each with their own chance.
 */
export function gapExplanation(stage: StageEvidence, from: StageEvidence, lookup: EvidenceLookup, req?: Requisition, roleTitle?: string): MarkExplanation {
  const outlook = pipelineTransitionOutlook(from);
  const people = from.current.length;
  return {
    title: `${stage.label} · gap`,
    description: people
      ? `${stage.label}${withRole(roleTitle)} is empty, and about ${outlook.label} of the ${counted(people, 'person', 'people')} in ${from.label} ${people === 1 ? 'is' : 'are'} expected to reach it. Fewer than 1 expected arrival makes an empty stage a gap.`
      : `${stage.label}${withRole(roleTitle)} is empty, and so is ${from.label}, so no one is expected to reach it from there.`,
    sections: people ? [{ key: 'upstream', label: `In ${from.label} now`, dateHeader: `Entered ${from.label}`, shape: 'rule', measureHeader: `Chance of reaching ${stage.label}`, rows: chanceRows(from, lookup, stage.label, req) }] : [],
    note: `Gap rule: a stage is red when it is empty now and fewer than 1 person is expected to arrive from the stage before it. Only the first such stage in a run of empty stages is red, and paused roles or roles with nothing to fill show no gaps. Only the stage directly before counts; earlier stages and future sourcing are not included. The expected figure is the ≈ under ${from.label}.`,
  };
}

const percentOf = (value: number | null) => value === null ? '—' : value > 0 && value < 0.01 ? `${(value * 100).toFixed(1)}%` : `${Math.round(value * 100)}%`;
const openingsOf = (needed: number | null) => needed === null ? 'the openings' : `${needed.toLocaleString()} ${needed === 1 ? 'opening' : 'openings'}`;
const peopleOf = (count: number) => `${count.toLocaleString()} ${count === 1 ? 'person' : 'people'}`;

/**
 * Why a box has its colour, in one sentence (owner decision 2026-10-05: a box
 * is the volume health of its stage). Null when the box says nothing about
 * volume (Unmapped, an empty stage that is not covered, a role not assessed).
 */
export function stageVolumeSentence(stage: StageEvidence, signal: StageSignal): string | null {
  if (signal.covered?.volume) {
    const by = signal.covered;
    const volume = by.volume!;
    return `Covered: the ${peopleOf(by.current.length)} in ${by.label} alone look like enough to fill ${openingsOf(volume.needed)} (${percentOf(volume.projection.fillProbability)} modelled chance, about ${(volume.projection.expectedAcceptances ?? 0).toFixed(1)} expected accepted offers) if rates hold. Keep sourcing until an offer is accepted.`;
  }
  const volume = signal.volume;
  if (!volume) return null;
  if (volume.health.tone === 'neutral') return `${stage.label} volume not judged: ${volume.health.detail.charAt(0).toLowerCase()}${volume.health.detail.slice(1)}`;
  const expected = volume.projection.expectedAcceptances ?? 0;
  const head = stage.current.length === 0
    ? `${stage.label}: no one here yet, with ${openingsOf(volume.needed)} still to fill.`
    : `${stage.label}: ${peopleOf(stage.current.length)} here, about ${expected < 0.01 && expected > 0 ? '<0.01' : expected.toFixed(2)} expected accepted ${expected === 1 ? 'offer' : 'offers'} against ${openingsOf(volume.needed)} still to fill; ${percentOf(volume.projection.fillProbability)} modelled chance these people alone fill the role.`;
  if (volume.health.tone === 'success') return `${head} Green: enough volume here.`;
  const need = volume.greenAt !== null
    ? ` About ${volume.greenAt.toLocaleString()} people here would turn it green, at about ${percentOf(volume.perPerson)} each.`
    : ' At the current rates, adding people here alone would not turn it green.';
  return `${head} ${volume.health.tone === 'warning' ? 'Orange' : 'Red'}: not enough volume here yet.${need}`;
}
