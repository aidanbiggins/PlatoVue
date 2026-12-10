// The phone's words: how a wait, a panel's votes, a chance of an offer and a
// person's queue read, in one place so every list and drawer says them alike.

import { saidYes, type PhoneBrief, type PhoneCandidate, type PhonePerson, type PhonePersonRole } from '../../../services/phoneBriefService';
import type { ScorecardChaseRow } from '../../../types/recruiterProductivityTypes';
import type { Requisition } from '../../../types/entities';

export const daysWord = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'day' : 'days'}`;

/** A median stay in days, as a reader says it: "under a day" below one. */
export function usualWord(days: number | null): string | null {
  if (days === null) return null;
  return days < 1 ? 'under a day' : daysWord(Math.round(days));
}

/** "18 days in Onsite · usually 1 day"; the age alone when no usual time is known. */
export function waitLine(item: Pick<PhoneCandidate, 'ageDays' | 'usualDays' | 'stageLabel'>): string {
  if (item.ageDays === null) return `${item.stageLabel} · time in stage not recorded`;
  const usual = usualWord(item.usualDays);
  return `${daysWord(item.ageDays)} in ${item.stageLabel}${usual ? ` · usually ${usual}` : ''}`;
}

/** "3 yes" / "3 yes, 1 no" / "No votes yet". no_decision is not a vote. */
export function votesWord(votes: { yes: number; no: number }): string {
  if (!votes.yes && !votes.no) return 'No votes yet';
  return [votes.yes ? `${votes.yes} yes` : null, votes.no ? `${votes.no} no` : null].filter(Boolean).join(', ');
}

export const percent = (rate: number) => `${Math.round(rate * 100)}%`;

/** Said in place of an empty list when no application at the alert steps has a time in stage to judge. */
export function briefTimingNote(brief: Pick<PhoneBrief, 'timing'> | null): string | null {
  const timing = brief?.timing;
  if (!timing || timing.current === 0 || timing.assessed > 0) return null;
  return 'Time in stage is not recorded for these roles yet, so nobody can be called stuck or on time.';
}

export const ROLE_WORD: Record<PhonePersonRole, string> = { HM: 'Hiring manager', RECRUITER: 'Recruiter', INTERVIEWER: 'Interviewer' };

/** "Hiring manager · Interviewer": what this person is on the list as. */
export function rolesWord(roles: PhonePersonRole[]): string {
  return roles.map(role => ROLE_WORD[role]).join(' · ');
}

/** What one person owes, in one line: "7 waiting · 4 after a yes · 2 scorecards". */
export function oweLine(person: Pick<PhonePerson, 'waiting' | 'waitingAfterYes' | 'scorecards'>): string {
  const parts: string[] = [];
  if (person.waiting.length) parts.push(`${person.waiting.length.toLocaleString()} waiting`);
  if (person.waitingAfterYes) parts.push(`${person.waitingAfterYes.toLocaleString()} after a yes`);
  if (person.scorecards.length) parts.push(`${person.scorecards.length.toLocaleString()} ${person.scorecards.length === 1 ? 'scorecard' : 'scorecards'}`);
  return parts.join(' · ');
}

/**
 * The note to send a person, to paste into Slack or an email. Roles and
 * counts only, never a candidate's name: the note leaves the app, and the
 * role and stage are enough to find them in Greenhouse.
 */
export function nudgeNote(person: Pick<PhonePerson, 'waiting' | 'scorecards'>, firstName: string | null, reqById: ReadonlyMap<string, Requisition>): string {
  const roleName = (reqId: string) => reqById.get(reqId)?.req_title || 'a role';
  const lines: string[] = [];
  const byRoleStage = new Map<string, { role: string; stage: string; count: number; yes: number; longest: number }>();
  for (const item of person.waiting) {
    const key = `${item.row.req.req_id}\u0000${item.stage}`;
    const entry = byRoleStage.get(key) ?? { role: roleName(item.row.req.req_id), stage: item.stageLabel, count: 0, yes: 0, longest: 0 };
    entry.count++;
    if (saidYes(item.journey)) entry.yes++;
    entry.longest = Math.max(entry.longest, item.ageDays ?? 0);
    byRoleStage.set(key, entry);
  }
  for (const { role, stage, count, yes, longest } of byRoleStage.values()) {
    const who = count === 1 ? '1 candidate' : `${count} candidates`;
    const verdict = yes === count ? (count === 1 ? ', every scorecard so far says yes' : ', every scorecard so far says yes on each') : yes ? `, every scorecard so far says yes on ${yes}` : '';
    lines.push(`• ${role}: ${who} at ${stage} waiting past the usual time${verdict} (${count === 1 ? '' : 'longest '}${daysWord(longest)})`);
  }
  const cards = scorecardRoles(person.scorecards, roleName);
  if (cards) lines.push(`• ${cards}`);
  return [`Hi${firstName ? ` ${firstName}` : ''},`, '', 'A few things are waiting on you in Greenhouse:', ...lines, '', 'Could you take a look today? Thank you.'].join('\n');
}

function scorecardRoles(cards: ScorecardChaseRow[], roleName: (reqId: string) => string): string | null {
  if (!cards.length) return null;
  const oldest = Math.max(...cards.map(card => card.daysWaiting));
  const roles = [...new Set(cards.map(card => roleName(card.reqId)))];
  const where = roles.length <= 2 ? ` for ${roles.join(' and ')}` : ` across ${roles.length} roles`;
  return `${cards.length === 1 ? '1 scorecard' : `${cards.length} scorecards`} to file${where} (${cards.length === 1 ? '' : 'oldest '}${daysWord(oldest)} since the interview)`;
}

/** The subject line of an emailed nudge. */
export function nudgeSubject(person: Pick<PhonePerson, 'waiting' | 'scorecards'>): string {
  const n = person.waiting.length + person.scorecards.length;
  return `${n} ${n === 1 ? 'thing' : 'things'} waiting on you in Greenhouse`;
}

/** One plain address: nothing a mail client would read as a second recipient or an added header (a CSV can put anything in Email). */
export function isPlainAddress(value: string): boolean {
  return /^[^\s?&#,;<>@]+@[^\s?&#,;<>@]+\.[^\s?&#,;<>@]+$/.test(value);
}
