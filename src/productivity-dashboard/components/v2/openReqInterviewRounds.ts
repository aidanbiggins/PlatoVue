/**
 * openReqInterviewRounds — how each application's interviews went, for a
 * role's stage drawer on Open Req Status.
 *
 * A round is the application's held sittings at one interview stage, under
 * the org's held rule (the classification every held count uses). The
 * sittings group into interviews by the held counts' own rule (groupLoops:
 * one step, or one day), and each interview's panel reads as the Interview
 * Calendar drawer reads one (panelScorecards): each interviewer's latest card
 * on it, owed until the application closes and not filed after. Rounds run up
 * to the stage the drawer counts (every interview stage for Offer and
 * unmapped stages), latest stage first. Nothing is inferred from a missing card.
 */
import { CandidateDisposition, CanonicalStage, type Candidate, type Event } from '../../types/entities';
import type { InterviewRoundFacts } from '../../types/evidence';
import type { ApplicationJourney, PipelineStage } from '../../services/openReqPipelineEvidence';
import type { EvidenceLookup } from '../../services/evidenceRows';
import { CALENDAR_STAGES, CALENDAR_STAGE_LABEL, bookedKitsOf, classifyInterviewSittings, groupLoops, isHeldStatus, type CalendarStage, type ClassifiedSitting, type SittingRuleOptions } from '../../services/interviewCalendarService';
import { panelScorecards, type PanelSitting } from './interview-calendar/calendarFormat';

/** One application: a candidate on one requisition. */
export const applicationKey = (candidate: Pick<Candidate, 'candidate_id' | 'req_id'>) => `${candidate.req_id}\u0000${candidate.candidate_id}`;

/** The interview stages a drawer's rounds come from: its own and those before it. */
function stagesUpTo(stage: PipelineStage): CalendarStage[] {
  const index = CALENDAR_STAGES.indexOf(stage as CalendarStage);
  if (index >= 0) return CALENDAR_STAGES.slice(0, index + 1);
  return stage === CanonicalStage.OFFER || stage === 'Other' ? CALENDAR_STAGES : [];
}

/**
 * Each application's rounds, keyed by `applicationKey`; an application with
 * no held round up to `stage` is absent. `rules` is the org's held rule, as
 * the role's other interview marks pass it.
 */
export function interviewRoundsByApplication(
  journeys: readonly ApplicationJourney[],
  stage: PipelineStage,
  events: readonly Event[],
  lookup: EvidenceLookup,
  now: Date,
  rules: SittingRuleOptions = {},
): Map<string, InterviewRoundFacts[]> {
  const rounds = new Map<string, InterviewRoundFacts[]>();
  const stages = stagesUpTo(stage);
  if (!stages.length || !journeys.length) return rounds;
  const own = new Map(journeys.map(journey => [applicationKey(journey.candidate), [] as Event[]]));
  for (const event of events) own.get(applicationKey({ candidate_id: event.candidate_id, req_id: event.req_id }))?.push(event);
  // Kits ever booked come from every event given, never one candidate's.
  const candidateRules: SittingRuleOptions = { ...rules, bookedKits: rules.bookedKits ?? bookedKitsOf(events) };
  const nameOf = (id: string) => lookup.userNameById.get(id) ?? null;
  for (const journey of journeys) {
    const { candidate } = journey;
    const key = applicationKey(candidate);
    const records = own.get(key);
    if (!records?.length) continue;
    const { sittings } = classifyInterviewSittings(records, () => candidate, now, undefined, candidateRules);
    // The calendar's own test for a closed application: an owed card is no longer chased.
    const closed = candidate.disposition !== CandidateDisposition.Active || !!candidate.hired_at;
    const list: InterviewRoundFacts[] = [];
    for (const calendarStage of [...stages].reverse()) {
      const held = sittings.filter(sitting => sitting.stage === calendarStage && isHeldStatus(sitting.status));
      if (!held.length) continue;
      const loops = groupLoops(held).map(loop => {
        const interviews: PanelSitting[] = loop.interviews.map((sitting: ClassifiedSitting) => ({
          status: sitting.status,
          startedAt: sitting.startedAt,
          endedAt: sitting.endedAt,
          candidateClosed: closed,
          interviewers: sitting.interviewerIds.map(id => {
            const card = sitting.scorecards?.get(id) ?? null;
            return { id, name: nameOf(id), scorecard: card ? { submittedAt: card.submittedAt, recommendation: card.recommendation } : null };
          }),
        }));
        const heldAt = new Date(Math.max(...loop.interviews.map(sitting => sitting.startedAt.getTime())));
        return {
          heldAt,
          ...(loop.startedAt.getTime() !== heldAt.getTime() ? { firstHeldAt: loop.startedAt } : {}),
          panel: panelScorecards({ interviews }, now).people.map(person => ({
            interviewer: person.name, state: person.state, recommendation: person.recommendation, owedHours: person.owedHours,
          })),
        };
      }).sort((a, b) => b.heldAt.getTime() - a.heldAt.getTime());
      list.push({ stage: CALENDAR_STAGE_LABEL[calendarStage], heldAt: loops[0].heldAt, panel: loops.flatMap(loop => loop.panel), loops });
    }
    if (list.length) rounds.set(key, list);
  }
  return rounds;
}
