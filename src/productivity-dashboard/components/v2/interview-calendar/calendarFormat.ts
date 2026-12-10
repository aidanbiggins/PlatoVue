import { format } from 'date-fns';
import { CALENDAR_STAGE_LABEL, HOSTED_SITTING_LABEL, isHeldStatus, RECORDED_SITTING_LABEL, type CalendarInterview, type CalendarInterviewer, type CalendarVisit, type VisitFlags } from '../../../services/interviewCalendarService';
import { CHART_PALETTE } from '../../../chartColors';
import type { CalendarStage } from '../../../services/interviewCalendarService';
import { voteOf, type ScorecardVote } from '../../../services/roleInterviewsService';
import { formatDateRange } from '../format';
import { getPathFromTab } from '../../../routes/routes';
import { clockRange } from '../../../utils/zonedTime';

export { clock, clockRange, zoneAbbrev, zonedClock, zonedDay, zonedHour } from '../../../utils/zonedTime';

type Dated = Pick<CalendarInterview, 'status' | 'datedBy'>;

/**
 * How every surface names a sitting recorded only by its scorecard, with how
 * it is dated when the card named no interview day; null for a booking.
 */
export function recordedNote(iv: Dated, atsName = 'Greenhouse'): string | null {
  if (iv.status !== 'recorded') return null;
  // Greenhouse's wording only for a synced org; a file import names its own source (guidance-13).
  const label = atsName === 'Greenhouse' ? RECORDED_SITTING_LABEL : `Recorded by scorecard, not scheduled in ${atsName}`;
  return iv.datedBy === 'submission' ? `${label}, dated by scorecard submission` : label;
}

/** How every surface labels a hosted sitting (a lunch, a meet and greet, a walk-out); null for an interview. */
export function hostedNote(iv: Pick<CalendarInterview, 'hosted'>): string | null {
  return iv.hosted ? HOSTED_SITTING_LABEL : null;
}

/**
 * A visit's hosted note: the label when every sitting on it is hosted; when
 * only some are, which ones ("No scorecard expected for Office Tour");
 * null when none is.
 */
export function visitHostedNote(interviews: ReadonlyArray<Pick<CalendarInterview, 'hosted' | 'kit'>>): string | null {
  const hosted = interviews.filter(iv => iv.hosted);
  if (!hosted.length) return null;
  if (hosted.length === interviews.length) return HOSTED_SITTING_LABEL;
  const kits = [...new Set(hosted.map(iv => iv.kit).filter((k): k is string => !!k))];
  return `${HOSTED_SITTING_LABEL} for ${kits.length ? kits.join(', ') : hosted.length === 1 ? 'one sitting' : `${hosted.length} sittings`}`;
}

/**
 * When one sitting was: a booking's clock range; for a recorded sitting its
 * day and "time not recorded", never a clock (Greenhouse keeps the card's day
 * at a placeholder noon, and a card with no day is dated by its submission).
 */
export function startLabel(iv: Dated & Pick<CalendarInterview, 'startedAt' | 'endedAt'>, zone?: string): string {
  if (iv.status !== 'recorded') return clockRange(iv.startedAt, iv.endedAt, zone);
  return `${format(iv.startedAt, 'EEE, MMM d')} · time not recorded${iv.datedBy === 'submission' ? ' · dated by scorecard submission' : ''}`;
}

/**
 * A visit's clock line: the range of its booked slots. A visit of recorded
 * sittings alone says "Recorded"; one that also has a booking keeps the
 * booking's clock, since the recorded sitting has none to add.
 */
export function visitClockLabel(visit: Pick<CalendarVisit, 'interviews' | 'startedAt' | 'endedAt'>, zone?: string): string {
  const timed = visit.interviews.filter(iv => iv.status !== 'recorded');
  if (timed.length === visit.interviews.length) return clockRange(visit.startedAt, visit.endedAt, zone);
  // The word a recorded sitting takes where a booking shows its clock.
  if (timed.length === 0) return visit.interviews.every(iv => iv.datedBy === 'submission') ? 'Recorded, dated by submission' : 'Recorded';
  let start = timed[0].startedAt;
  let end: Date | null = null;
  for (const iv of timed) {
    if (iv.startedAt < start) start = iv.startedAt;
    if (iv.endedAt && (!end || iv.endedAt > end)) end = iv.endedAt;
  }
  return clockRange(start, end, zone);
}

/** "Sep 28 – Oct 4, 2026": the app's one date-range style. */
export const weekLabel = formatDateRange;

/** The viewer's time zone as people say it ("Mountain Daylight Time"), else its id. */
export function timeZoneName(now: Date = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZoneName: 'long' }).formatToParts(now).find(p => p.type === 'timeZoneName');
    return part?.value ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'your time zone';
  }
}

/**
 * Stage is this page's main encoding, so each stage takes a hue its
 * neighbours cannot be mistaken for. The app-wide stage colours give HM
 * screen and onsite two violets a few degrees apart (#8b5cf6, #a855f7), which
 * no one could tell apart as a dot, a block edge or a slice of a day's bar.
 * Screen, HM screen and final keep their app-wide colours (teal, violet,
 * pink), so a colour means the same stage here as on the pages beside this
 * one; onsite takes the palette's blue, which elsewhere marks only Applied, a
 * stage this page never shows. Amber and green stay out: on this page they
 * mean "needs a look" and "in progress".
 */
const CALENDAR_STAGE_COLOR: Record<CalendarStage, string> = {
  SCREEN: CHART_PALETTE.PRIMARY, // teal, as everywhere else
  HM_SCREEN: CHART_PALETTE.SECONDARY, // violet, as everywhere else
  ONSITE: CHART_PALETTE.QUATERNARY, // blue
  FINAL: CHART_PALETTE.SENARY, // pink, as everywhere else
};

export const stageColor = (stage: CalendarStage) => CALENDAR_STAGE_COLOR[stage];

/**
 * Why a visit needs a look, in three lengths: the full reason for the
 * tooltip and the drawer; the short one the "Needs a look" chips use; and
 * the card one, which fits an 8.5rem day column at text-xs, printed on the
 * block (the week board) or under the role (the day view, the phone agenda
 * and the list). The order decides which reason a card names first.
 */
export const FLAG_TEXT: Array<[keyof VisitFlags, string, string, string]> = [
  ['inexperienced', 'No experienced interviewer on the panel', 'No experienced interviewer', 'No experienced panel'],
  ['declined', 'An interviewer declined the invite', 'Invite declined', 'Invite declined'],
  ['overdueScorecards', 'Scorecards overdue', 'Scorecards overdue', 'Scorecards overdue'],
  ['lapsed', 'Did not happen (cancelled or never marked)', 'Did not happen', 'Did not happen'],
  ['noInterviewers', 'No interviewer recorded', 'No interviewer recorded', 'No interviewer'],
];

/** The card-length warning a flagged visit prints: the first reason, then "+N" for the rest; null when nothing is flagged. */
export function flagLine(flags: VisitFlags): string | null {
  const flagged = FLAG_TEXT.filter(([k]) => flags[k] > 0);
  if (flagged.length === 0) return null;
  return `${flagged[0][3]}${flagged.length > 1 ? ` +${flagged.length - 1}` : ''}`;
}

/** The full reasons a visit needs a look, one per flag, in FLAG_TEXT order. */
export const flagReasons = (flags: VisitFlags): string[] => FLAG_TEXT.filter(([k]) => flags[k] > 0).map(([, full]) => full);

/** A visit's hover details as parts: the hover card lays them out in sections; screen readers read them as lines. */
export interface VisitDetailParts {
  /** "11:45 AM – 3:30 PM". */
  when: string;
  /** The interview names, or the stage when none is recorded. */
  what: string;
  /** How a scorecard-only sitting was recorded; null for a booked one. */
  recordedNote: string | null;
  /** Which sittings expect no scorecard (visitHostedNote); null when every one is an interview. */
  hostedNote: string | null;
  /** The panel; empty when none is recorded. */
  panel: Array<{ id: string; name: string }>;
  /** Say "No interviewer recorded" when the panel is empty (an import that records panels). */
  panelMissing: boolean;
  recruiter: string | null;
  recruiterId: string | null;
  scheduledBy: string | null;
  scheduledById: string | null;
  rescheduled: number;
  votes: Array<{ id: string; name: string; recommendation: string; label: string }>;
  /** "Candidate closed before the slot", "Cancelled in Greenhouse". */
  outcome: string | null;
  needsALook: string[];
}

export function visitDetailParts(visit: Pick<CalendarVisit, 'interviews' | 'stage' | 'startedAt' | 'endedAt' | 'first'>, flags: VisitFlags, mask: (name: string) => string, atsName = 'Greenhouse', panelChecks = true, zone?: string): VisitDetailParts {
  const votes = visitVotes(visit.interviews);
  const panel = [...new Map(visit.interviews.flatMap(iv => iv.interviewers).map(p => [p.id, { id: p.id, name: p.name ? mask(p.name) : 'Unknown interviewer' }])).values()];
  const kits = [...new Set(visit.interviews.map(iv => iv.kit).filter((k): k is string => !!k))];
  const recorded = visit.interviews.find(iv => iv.status === 'recorded') ?? null;
  const closed = visit.interviews.every(iv => iv.status === 'closed');
  const cancelled = visit.interviews.every(iv => iv.status === 'cancelled');
  return {
    when: visitClockLabel(visit, zone),
    what: kits.length ? kits.join(', ') : CALENDAR_STAGE_LABEL[visit.stage],
    recordedNote: recorded ? recordedNote(recorded, atsName) : null,
    hostedNote: visitHostedNote(visit.interviews),
    panel,
    panelMissing: panel.length === 0 && panelChecks,
    recruiter: visit.first.recruiterName ? mask(visit.first.recruiterName) : null,
    recruiterId: visit.first.recruiterId ?? null,
    scheduledBy: visit.first.scheduledByName ? mask(visit.first.scheduledByName) : null,
    scheduledById: visit.first.scheduledById ?? null,
    rescheduled: Math.max(...visit.interviews.map(iv => iv.rescheduleCount)),
    votes: votes.map(v => ({ id: v.id, name: v.name ? mask(v.name) : 'Unknown interviewer', recommendation: v.recommendation, label: recommendationLabel(v.recommendation) ?? v.recommendation })),
    outcome: closed ? 'Candidate closed before the slot' : cancelled ? `Cancelled in ${atsName}` : null,
    needsALook: flagReasons(flags),
  };
}

/**
 * What a hover shows for a visit, one line each, in the one order every
 * view uses: when and what, how it was recorded, the panel, the owners, the
 * votes, why it did not happen, and why it needs a look. Screen readers get
 * it once, as the description; the hover card lays the same parts out in
 * sections (VisitHoverCard). `mask` is the page's name masking.
 */
export function visitDetailLines(visit: Pick<CalendarVisit, 'interviews' | 'stage' | 'startedAt' | 'endedAt' | 'first'>, flags: VisitFlags, mask: (name: string) => string, atsName = 'Greenhouse', panelChecks = true, zone?: string): string[] {
  return detailLinesOf(visitDetailParts(visit, flags, mask, atsName, panelChecks, zone));
}

export function detailLinesOf(d: VisitDetailParts): string[] {
  return [
    `${d.when} · ${d.what}`,
    d.recordedNote,
    d.hostedNote,
    d.panel.length ? `Interviewers: ${d.panel.map(p => p.name).join(', ')}` : d.panelMissing ? 'No interviewer recorded' : null,
    d.recruiter ? `Recruiter: ${d.recruiter}` : null,
    d.scheduledBy ? `Scheduled by: ${d.scheduledBy}${d.rescheduled > 0 ? ` · rescheduled ${d.rescheduled}×` : ''}` : null,
    d.votes.length ? `Scorecards: ${d.votes.map(v => `${v.name} — ${v.label}`).join('; ')}` : null,
    d.outcome,
    ...d.needsALook.map(r => `Needs a look: ${r}`),
  ].filter((line): line is string => !!line);
}

const RECOMMENDATION: Record<string, string> = { strong_yes: 'Strong yes', yes: 'Yes', no: 'No', definitely_not: 'Definitely not', no_decision: 'No decision' };
export const recommendationLabel = (rec: string | null) => (rec ? RECOMMENDATION[rec] ?? rec.replace(/_/g, ' ') : null);

/** The text colour a recommendation reads in: yes for, no against, anything else (no decision, none recorded) muted. */
const VOTE_CLASS: Record<ScorecardVote, string> = { yes: 'text-success', no: 'text-destructive', noDecision: 'text-muted-foreground' };
export const recommendationClass = (rec: string | null): string => {
  const vote = voteOf(rec);
  return vote ? VOTE_CLASS[vote] : 'text-muted-foreground';
};

/** The chip colours a recommendation reads in: a filled chip for a yes or a no, muted otherwise. */
export const recommendationChipClass = (rec: string | null): string => {
  const vote = voteOf(rec);
  return vote === 'yes' ? 'bg-success/15 text-success' : vote === 'no' ? 'bg-destructive/15 text-destructive' : 'bg-muted text-muted-foreground';
};

/** The badge tone a recommendation reads in. */
export const recommendationTone = (rec: string | null): 'success' | 'destructive' | 'neutral' => {
  const vote = voteOf(rec);
  return vote === 'yes' ? 'success' : vote === 'no' ? 'destructive' : 'neutral';
};

export interface VisitVote { id: string; name: string | null; recommendation: string }

/**
 * Every recorded vote on a visit's held sittings, one per interviewer (their
 * latest), in panel order. A scorecard owed, or filed with no recommendation,
 * is not a vote and is left out, and so is a card on a hosted sitting.
 */
export function visitVotes(interviews: Array<Pick<CalendarInterview, 'status' | 'interviewers' | 'hosted'>>): VisitVote[] {
  const seen = new Map<string, VisitVote & { at: number }>();
  for (const iv of interviews) {
    if (!isHeldStatus(iv.status) || iv.hosted) continue;
    for (const p of iv.interviewers) {
      if (!p.scorecard?.recommendation) continue;
      const at = p.scorecard.submittedAt.getTime();
      const prior = seen.get(p.id);
      if (!prior || prior.at < at) seen.set(p.id, { id: p.id, name: p.name, recommendation: p.scorecard.recommendation, at });
    }
  }
  return [...seen.values()].map(({ at, ...vote }) => vote);
}

export interface VoteSegment { text: string; className: string }

/**
 * The votes in a few words: each person's word up to two votes ("Yes · No"),
 * a tally past that ("2 yes · 1 no"). Strong yes counts as yes and definitely
 * not as no in the tally; the words keep Greenhouse's own labels.
 */
export function voteSegments(votes: VisitVote[]): VoteSegment[] {
  if (!votes.length) return [];
  if (votes.length <= 2) return votes.map(v => ({ text: recommendationLabel(v.recommendation) ?? v.recommendation, className: recommendationClass(v.recommendation) }));
  const tally: Record<ScorecardVote, number> = { yes: 0, no: 0, noDecision: 0 };
  for (const v of votes) { const vote = voteOf(v.recommendation); if (vote) tally[vote]++; }
  return [
    tally.yes > 0 ? { text: `${tally.yes} yes`, className: VOTE_CLASS.yes } : null,
    tally.no > 0 ? { text: `${tally.no} no`, className: VOTE_CLASS.no } : null,
    tally.noDecision > 0 ? { text: `${tally.noDecision} no decision`, className: VOTE_CLASS.noDecision } : null,
  ].filter((s): s is VoteSegment => !!s);
}

/**
 * The votes as one short token for a card, where a second word would be cut
 * off and a split verdict could read as a pass: the label when every vote
 * agrees ("Strong yes"), a count when they agree in kind but not in word
 * ("2 yes"), and "Mixed" when they split. The hover, the list and the drawer
 * keep each person's word. Mixed reads muted, never amber: on this page amber
 * means "needs a look", and a split verdict is a fact, not a warning.
 */
export function cardVoteSegments(votes: VisitVote[]): VoteSegment[] {
  if (!votes.length) return [];
  const kinds = new Set(votes.map(v => voteOf(v.recommendation) ?? v.recommendation));
  if (kinds.size > 1) return [{ text: 'Mixed', className: 'text-muted-foreground' }];
  const labels = new Set(votes.map(v => recommendationLabel(v.recommendation) ?? v.recommendation));
  if (labels.size === 1) return [{ text: [...labels][0], className: recommendationClass(votes[0].recommendation) }];
  const kind = voteOf(votes[0].recommendation);
  return [{ text: `${votes.length} ${kind === 'noDecision' ? 'no decision' : kind}`, className: recommendationClass(votes[0].recommendation) }];
}

/** The vote segments as one line of text: "Yes · No". */
export const voteText = (votes: VisitVote[]): string => voteSegments(votes).map(s => s.text).join(' · ');

const RESPONSE: Record<string, string> = { accepted: 'Accepted', declined: 'Declined', tentative: 'Tentative', needs_action: 'No reply yet' };
export const responseLabel = (p: Pick<CalendarInterviewer, 'response'>) => (p.response ? RESPONSE[p.response] : 'No response recorded');

/** "14 of this interview in the past year · 52 in all"; a floor says "at least". */
export function experienceLine(p: Pick<CalendarInterviewer, 'kitCount' | 'windowCount' | 'partial'>, windowDays: number): string {
  const span = windowDays === 365 ? 'the past year' : `the past ${windowDays} days`;
  const floor = p.partial ? 'At least ' : '';
  return `${floor}${p.kitCount} of this interview in ${span} · ${p.windowCount} in all${p.partial ? ' (loaded history is incomplete)' : ''}`;
}

/**
 * The calendar's source, by name: "Greenhouse" for a synced org, or while it
 * is not yet known whether the org is synced (the wording before the check);
 * "your ATS" for an org that imports files.
 */
export function calendarAtsName(atsSynced: boolean | null | undefined): string {
  return atsSynced === false ? 'your ATS' : 'Greenhouse';
}

/** "the Greenhouse calendar" or "your ATS calendar". */
export function calendarSourcePhrase(atsName: string): string {
  return atsName === 'Greenhouse' ? 'the Greenhouse calendar' : `${atsName} calendar`;
}

/** Where the Interviewers page lists every reschedule. */
export const RESCHEDULES_PATH = `${getPathFromTab('interviewers')}?view=reschedules`;

/** The panel reading lives in the services (panelScorecards), so a service can read a held loop's panel too. */
export { panelScorecards, type PanelScorecard, type PanelScorecardSummary, type PanelSitting } from '../../../services/panelScorecards';
