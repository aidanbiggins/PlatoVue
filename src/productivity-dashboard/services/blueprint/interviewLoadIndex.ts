/**
 * interviewLoadIndex — the interview time each candidate took at each step,
 * from the interviews that were held: one record per candidate and step,
 * built in the benchmarks Worker beside the hire index (the classification
 * behind it is a whole-dataset pass, too heavy for the page).
 *
 * Held means the calendar's one rule (isHeldStatus: completed, held, or
 * recorded while scorecard-only interviews count). Minutes are booked slot
 * lengths only, times the people who sat each one: a sitting with no booked
 * length makes its record incomplete, and the plan leaves incomplete records
 * out rather than guess (no estimate is folded in). Final interviews count
 * toward the onsite step, as in the funnel.
 *
 * Plain numbers and strings only: structured-cloned out of the Worker.
 */

import type { Candidate, Event, User } from '../../types/entities';
import type { DashboardConfig } from '../../types/config';
import { isHeldStatus, type CalendarStage } from '../interviewCalendarService';
import { interviewContextOf } from '../interviewContext';

export type LoadStep = 'SCREEN' | 'HM_SCREEN' | 'ONSITE';
export const LOAD_STEPS: LoadStep[] = ['SCREEN', 'HM_SCREEN', 'ONSITE'];
const STEP_OF: Record<CalendarStage, LoadStep> = { SCREEN: 'SCREEN', HM_SCREEN: 'HM_SCREEN', ONSITE: 'ONSITE', FINAL: 'ONSITE' };

export interface InterviewLoadRecord {
  candidateId: string;
  reqId: string;
  step: LoadStep;
  /** Booked minutes × people in the room, summed over the step's held sittings. */
  personMinutes: number;
  sittings: number;
  /** Every sitting had a booked length (an incomplete record is never used for a median). */
  complete: boolean;
  /** Who sat them (user ids), once each. */
  sitters: string[];
}

export function buildInterviewLoadIndex(
  events: Event[],
  candidates: Candidate[],
  users: User[],
  config: DashboardConfig,
  asOf: Date,
): InterviewLoadRecord[] {
  const context = interviewContextOf(events, candidates, asOf, {
    countScorecardOnly: config.countScorecardOnlyInterviews ?? true,
    timezone: config.timezone,
    interviewSteps: config.interviewSteps,
    users,
    // Booked lengths only: no store medians are needed or built.
    rowsAreStore: false,
  });
  const byKey = new Map<string, InterviewLoadRecord & { sitterSet: Set<string> }>();
  for (const s of context.classification.sittings) {
    if (!isHeldStatus(s.status)) continue;
    const step = STEP_OF[s.stage];
    if (!step) continue;
    const key = `${s.candidateId}|${step}`;
    let rec = byKey.get(key);
    if (!rec) {
      rec = { candidateId: s.candidateId, reqId: s.reqId, step, personMinutes: 0, sittings: 0, complete: true, sitters: [], sitterSet: new Set() };
      byKey.set(key, rec);
    }
    rec.sittings += 1;
    const people = Math.max(1, s.interviewerIds.length);
    if (s.durationMin === null || !(s.durationMin > 0)) rec.complete = false;
    else rec.personMinutes += s.durationMin * people;
    for (const id of s.interviewerIds) rec.sitterSet.add(id);
  }
  return [...byKey.values()].map(({ sitterSet, ...rec }) => ({ ...rec, sitters: [...sitterSet] }));
}
