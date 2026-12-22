/**
 * Evidence — the rows behind a number.
 *
 * Every number a V2 screen shows (a KPI tile, a table row, a heatmap cell, a
 * chart bar, a line in a list) opens the rows it was counted from, in one
 * drawer with one layout: the candidate (linked to the ATS record when the
 * ids are known), the requisition, the recruiter and hiring manager, the
 * stage, the date that put the row in the count, and the ATS's reason when
 * there is one. This is the row shape that drawer renders. Build rows with
 * `evidenceRowOf` (services/evidenceRows.ts) and open them with
 * `useEvidence().openEvidence(...)`.
 *
 * A connected tool's totals (Juicebox outreach) have no candidate rows: the
 * people behind them stay in the tool. Their drawer lists the tool's stored
 * weekly rows instead, one per person per week (the 'outreach' shape), and
 * the measure column adds up to the number on the screen.
 */
import type { OutreachMeasure } from './outreach';

/**
 * What became of an application after it reached a stage, as the ATS
 * recorded it. `reason` is the ATS's own reason label (why the company
 * rejected, or what the candidate said when withdrawing or declining); null
 * when none was recorded. `detail` places it: "at Onsite", "now in Offer".
 */
export interface JourneyOutcome {
  kind: 'hired' | 'declined' | 'withdrew' | 'rejected' | 'transferred' | 'here' | 'moved' | 'closed';
  label: string;
  at: Date | null;
  reason: string | null;
  detail: string | null;
}

export interface EvidenceRow {
  candidateId: string;
  /** ATS person id — deep links only, never PII. */
  atsCandidateId: string | null;
  reqId: string;
  reqNumber: string | null;
  reqTitle: string | null;
  /** Stage the candidate sits in now, or the stage the count refers to. */
  currentStage: string | null;
  /** ATS reason label (rejection, withdrawal, decline), when the count is about one. */
  reason: string | null;
  /** The timestamp that put this row in the count. Null when the count is not dated. */
  at: Date | null;
  /** Normalised source channel (referral, agency, inbound), when the record carries one. */
  source?: string | null;
  recruiterName: string | null;
  hiringManagerName: string | null;
  offerOutcome?: 'accepted' | 'declined' | 'closed' | 'pending';
  /** What became of an application that reached a stage: hired, declined, withdrew, rejected, still in process. Set on "ever reached" rows. */
  journeyOutcome?: JourneyOutcome;
  /** An offer still waiting on the candidate: the facts a reader chases it with. */
  outstanding?: OutstandingOfferFacts;
  /** A candidate's interviews at one stage on one day, as the interview calendar shows them. */
  interview?: InterviewEvidenceFacts;
  /** The row's own figure when the number is a median, sum or weight over the rows (section.measureHeader names it). */
  measure?: EvidenceMeasure;
  /** Shape 'upcomingInterview': the interviews held earlier on this application, oldest first, each with its scorecards. */
  earlierInterviews?: EarlierInterviewFacts[];
  /** Shape 'scorecard': one filed scorecard on the interview in `interview`; `at` is when it was filed, or the interview's day when the count is dated by it (section.dateHeader says which). */
  scorecard?: ScorecardEvidenceFacts;
  /** Shape 'stageScorecards': the interview rounds held on the application up to the stage the drawer counts, latest stage first. */
  interviewRounds?: InterviewRoundFacts[];
}

/** Where one interviewer's scorecard stands on an interview, by the calendar drawer's rule (panelScorecards). Names are masked on screen. */
export interface InterviewSeatFacts {
  interviewer: string | null;
  state: 'vote' | 'no-vote' | 'owed' | 'closed';
  recommendation: string | null;
  /** Hours since their sitting ended, for an owed card. */
  owedHours: number | null;
}

/**
 * One interview round: the application's held interviews at one stage. Each
 * interview is the calendar's loop (groupLoops: one step, or one day, however
 * many sittings it took) and reads as the calendar drawer reads a panel:
 * each interviewer's latest card on it, owed until the application closes,
 * then not filed. Two interviews at one stage stay two, so a card owed on the
 * later one is never hidden by a vote on the earlier.
 */
export interface InterviewRoundFacts {
  /** The stage as the calendar names it ("Onsite"). */
  stage: string;
  /** The round's latest sitting. */
  heldAt: Date;
  /** Every interview's seats together, the latest interview's first: what the round's line counts. */
  panel: InterviewSeatFacts[];
  /** Each interview, latest first. */
  loops: Array<{
    /** Its latest sitting, and its first when it ran over more than one day. */
    heldAt: Date;
    firstHeldAt?: Date;
    panel: InterviewSeatFacts[];
  }>;
}

/** A filed scorecard: who filed it and the overall recommendation Greenhouse recorded, if any. */
export interface ScorecardEvidenceFacts {
  /** The interviewer's name as recorded (masked on screen); null when the ATS gave none. */
  interviewer: string | null;
  /** Greenhouse's overall_recommendation value (strong_yes, yes, no, definitely_not, no_decision); null when none was recorded. */
  recommendation: string | null;
}

/** An interview held earlier on the application (completed, or a scorecard was filed against it). */
export interface EarlierInterviewFacts {
  /** The interview's name in the ATS, else its stage. */
  name: string;
  /** The stage as the calendar names it. */
  stage: string;
  startedAt: Date;
  /** Recorded by scorecard, not scheduled in Greenhouse: `startedAt` is the day its card names, not a time. */
  recorded?: boolean;
  /** One per interviewer on the panel. `filed` false: the scorecard is owed. Names are masked on screen. */
  scorecards: Array<{ interviewer: string | null; filed: boolean; recommendation: string | null }>;
}

/**
 * A row's figure behind a number that is not a plain count: the days a hire
 * took to fill, the weight a hire carries, the days a req has been open.
 * `value` sorts (null sorts last, never as 0); `text` is what the cell says.
 */
export interface EvidenceMeasure {
  value: number | null;
  text: string;
}

export interface InterviewEvidenceFacts {
  /** The stage as the calendar names it ("Recruiter screen", "Onsite"). */
  stage: string;
  /** Interview names the ATS recorded, in order. */
  kits: string[];
  /** Interviewer names, one per person, as recorded (masked on screen); null when the ATS gave none. */
  interviewers: (string | null)[];
  /** The last recorded end; null when none was recorded. */
  endsAt: Date | null;
  /**
   * Each local day the interview sat on, in order: the day's first start and
   * last recorded end. One entry for a one-day visit; a loop split over days
   * (one Greenhouse interview held on two days) lists each. Absent on rows
   * built before it existed.
   */
  days?: Array<{ startedAt: Date; endedAt: Date | null; /** This day's start is a day, not a time (recorded by scorecard only). */ dateOnly?: boolean }>;
  /** Completed, Booked, Did not happen, and so on. */
  status: string;
  /**
   * The start is a day, not a time: an interview recorded by scorecard only,
   * whose card names the day at a placeholder noon. The drawer prints no clock.
   */
  dateOnly?: boolean;
  /**
   * The office time zone the Interview Calendar showed these times in (its
   * Office time); absent on the reader's clock. A dateOnly day never moves.
   */
  timeZone?: string;
  /** Who organised it in the ATS (masked on screen); absent when the row does not say. */
  scheduledBy?: string | null;
  /** How the booking moved (the reschedule report's rows). */
  reschedule?: InterviewRescheduleFacts;
}

/** A booking's moves as the sync recorded them. */
export interface InterviewRescheduleFacts {
  /** Moves, a rebooking included. */
  moves: number;
  /** It replaced a booking Greenhouse cancelled. */
  rebooked: boolean;
  /** The first start the sync saw for the interview; null when unknown. */
  originalStartedAt: Date | null;
  /** A move came after an interviewer on the booking had declined. A recorded fact, not a cause. Null when not recorded. */
  afterDecline: boolean | null;
}

export interface OutstandingOfferFacts {
  /** When the requisition opened; null when the ATS did not record it. */
  roleOpenedAt: Date | null;
  /** Start date the offer proposes; null when it names none. */
  proposedStart: Date | null;
  /** When the offer lapses; null when the offer records no expiry. */
  expiresAt: Date | null;
  /** Other active candidates on the role at the final stage. */
  finalBackups: number;
  /** Other offers out on the role, waiting on their candidates. */
  otherOffers: number;
  /** Openings still to fill on the role (before any offer is accepted); null when the ATS does not settle it. */
  openings: number | null;
}

/**
 * A pointer a service leaves beside a count: the candidate it counted and the
 * timestamp that put them there (an event time, a stage entry, an applied
 * date). Screens turn refs into rows with `evidenceRowsForRefs`; a candidate
 * counted twice (two events, two stays) appears twice, so a section's row
 * count stays equal to the number on the screen.
 */
export interface EvidenceRef {
  candidateId: string;
  at: Date | null;
  /** The stage the count refers to, when it is not the candidate's current stage. */
  stage?: string | null;
  /** The ATS reason the count refers to, when the count is about one (or the credit rule that put it on its row). */
  reason?: string | null;
  /**
   * The event counted, when one event can sit on more than one row (a screen
   * two recruiters sat), so a total across rows counts it once.
   */
  eventId?: string;
}

/** Which extra columns a section shows beside candidate, date and requisition. */
/** `hire`: the people behind a hire count, with the channel they came through beside the recruiter and hiring manager. */
/** `interview`: interviews from the calendar, with the time, the interview and the panel. */
/** `outreach`: a connected tool's weekly rows (section.outreach), not candidates; the measure column adds up to the number. */
/** `rule`: why each row is in the count, in words (the row's `reason`), beside its source and date; for counts a rule produced (stale, pass-through). */
/** `upcomingInterview`: one role's candidates with a booked interview: the slot (row.interview) and the interviews held before it (row.earlierInterviews). */
/** `scorecard`: one row per filed scorecard: when it was filed, the interview it answers (row.interview), who filed it and their recommendation (row.scorecard). */
/** `stageScorecards`: one role's applications in one stage, a section per source: the date, the requisition and how each interview round went (row.interviewRounds). */
/** `recording`: a recording tool's calls (section.recordings), not candidates: when, how long, the role, stage, panel, which Greenhouse interview it matched, and a link into the tool. */
/** `usageEvent`: an organization's own product events (section.usageEvents), not candidates: when, which event, and its fixed codes. Staff pages only. */
export type EvidenceShape = 'reason' | 'people' | 'reqSummary' | 'offer' | 'source' | 'hire' | 'outstandingOffer' | 'interview' | 'outreach' | 'rule' | 'upcomingInterview' | 'scorecard' | 'stageScorecards' | 'recording' | 'usageEvent';

/**
 * One product event an organization's people recorded (product_analytics),
 * as a staff readout counted it: never free text, only the event's fixed
 * codes (error class, source, viewport), each as its key and value.
 */
export interface UsageEventEvidenceRow {
  id: string;
  /** When it was recorded. */
  at: Date;
  /** The event as the screen names it ("Example data failed"). */
  label: string;
  /** Its fixed codes, in the order recorded; empty when it carried none. */
  codes: Array<{ key: string; value: string }>;
}

/**
 * One recorded call (BrightHire, Metaview), as the interview-recordings sync
 * stored it: facts only, never a candidate's name or anything said on it.
 */
export interface RecordingEvidenceRow {
  id: string;
  /** When the recording started. */
  startedAt: Date;
  /** The recording's length in seconds; null while it is processing or when the tool does not say. */
  durationSeconds: number | null;
  /** The Greenhouse booking it matched; null when it matched none. */
  bookedStartedAt: Date | null;
  bookedEndedAt: Date | null;
  /** The tool's stage name. */
  stage: string | null;
  /** PlatoVue's requisition, when the tool's requisition number resolves to one. */
  reqId: string | null;
  /** The requisition number the tool carries. */
  reqNumber: string | null;
  reqTitle: string | null;
  /** PlatoVue people on the call (masked on screen). */
  interviewers: string[];
  /** Interviewers the tool listed that match no PlatoVue person. */
  unknownInterviewers: number;
  /** How the call matched a Greenhouse interview, in words. */
  match: string;
  /** The application of the interview it matched (an id: the drawer prints the id-derived label); null when unmatched. */
  candidateId: string | null;
  /** Opens the call in the tool; the viewer's own access there applies. */
  url: string | null;
  /** The tool's name ('BrightHire'). */
  tool: string;
}

/** One person's week of outreach, as the tool counted it at that week's last read. */
export interface OutreachEvidenceRow {
  id: string;
  /** YYYY-MM-DD, the Monday (UTC). */
  weekStart: string;
  /** 'This week so far' or 'May be incomplete'; null for a settled week. */
  weekNote: string | null;
  /** 'As of Sep 21, 9:00 AM' when the last sync did not read the row's week; null when it did. */
  readNote: string | null;
  /** The person's name, masked by the drawer; null when there is no name to show. */
  person: string | null;
  /** Shown in place of a name ('Juicebox user …a1b2', 'No owner recorded'). */
  personLabel: string;
  /** A second line under the person ('No PlatoVue person has this email'). */
  personNote: string | null;
  /** How the people were put into outreach, in words ('By an agent, no one approving'). */
  enrolledBy: string;
  /** What this row adds to the section's measure. */
  value: number;
  contacted: number;
  replied: number;
  interested: number;
  stillRunning: number;
}

export interface EvidenceSectionSpec {
  key: string;
  /** The label as it reads on the screen the number came from. */
  label: string;
  /** Header for the date column ("Hired on", "Applied on", "Entered on"). */
  dateHeader: string;
  shape: EvidenceShape;
  rows: EvidenceRow[];
  requisitions?: (Pick<EvidenceRow, 'reqId' | 'reqNumber' | 'reqTitle'> & { measure?: EvidenceMeasure; /** The figures `extraMeasures` names, by key. */ extra?: Record<string, EvidenceMeasure> })[];
  /**
   * Shape 'reqSummary' only: more figures per requisition (the last screen,
   * the days open), each its own sortable column after the measure column,
   * in this order; each requisition carries them in `extra`, by key. Absent:
   * the section shows as it always has.
   */
  extraMeasures?: Array<{ key: string; header: string }>;
  /**
   * Shape 'reqSummary' only: the column the section opens sorted on
   * ('measure', 'count', 'req' or an extra measure's key) and which way.
   * Absent: the measure column largest first, else the count.
   */
  initialSort?: { column: string; direction: 'asc' | 'desc' };
  /**
   * Shape 'reqSummary' only: how requisitions tied on the sorted column are
   * ordered (by another column, same keys as initialSort) before falling
   * back to the requisition's name. Absent: by name.
   */
  tieBreak?: { column: string; direction: 'asc' | 'desc' };
  countHeader?: string;
  /**
   * Header of the measure column ("Days to fill", "Weight", "Days open").
   * Set it when the rows (or, for 'reqSummary', the requisitions) carry a
   * `measure`; the column is shown only then.
   */
  measureHeader?: string;
  /**
   * Shape 'outreach' only: the tool's weekly rows and the measure they add
   * up to. The section's count is `total`; `rows` above stays empty.
   */
  outreach?: {
    measure: OutreachMeasure;
    measureLabel: string;
    total: number;
    rows: OutreachEvidenceRow[];
  };
  /**
   * Shape 'recording' only: the recorded calls behind the number. The
   * section's count is their number; `rows` above stays empty.
   */
  recordings?: RecordingEvidenceRow[];
  /**
   * Shape 'usageEvent' only: the product events behind the number. The
   * section's count is their number; `rows` above stays empty.
   */
  usageEvents?: UsageEventEvidenceRow[];
}

/**
 * A button the drawer offers under the rows — "Open the req", "See the
 * pipeline". The drawer closes before the action runs, so the action may open
 * another overlay.
 */
export interface EvidenceAction {
  label: string;
  onSelect: () => void;
}

/** What a screen hands the shared drawer. */
export interface EvidenceRequest {
  /** The number's name, as it reads on the screen ("Hires", "Referral · Screen"). */
  title: string;
  /** One sentence: what the rows are and the window they were counted in. */
  description?: string;
  /**
   * Eyebrow above the title outside the app shell. In the app the eyebrow is
   * always the page's name (EvidenceProvider pageName); put counts and other
   * facts in the description, not here.
   */
  subtitle?: string;
  sections: EvidenceSectionSpec[];
  /** A closing note about what the rows cannot show (undated records, proxies). */
  note?: string;
  /**
   * The line under the section tiles, when the drawer's own ("Totals match
   * the numbers on the screen") does not say how these sections add up.
   */
  sectionsNote?: string;
  /** At most two buttons in the drawer footer; the drawer closes first, then runs one. */
  actions?: EvidenceAction[];
  /**
   * A picture of the rows before the rows: a source-mix chart, a cohort
   * toggle. Rendered above the section navigation. Keep it to what a reader
   * needs to choose a section; the rows themselves stay in the sections.
   */
  summary?: import('react').ReactNode;
}
