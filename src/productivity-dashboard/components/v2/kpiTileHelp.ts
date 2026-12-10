/**
 * How a tile's number is counted: the `helpText` of a KPICardV2.
 *
 * Nothing here is a new definition. Each sentence comes from one of three
 * places, named at its group:
 *   - the page's Help-center text (help/pageHelp/*.ts), quoted. These are
 *     checked against that text by __tests__/kpiTileHelp.test.ts, so a change
 *     to the page's help shows up there;
 *   - the page's own help drawer (sourcerHelp, interviewerHelp), which is JSX
 *     and so not checked by the test;
 *   - the tile's own subtitle, drill-down description or `noEvidence`, where
 *     the Help center carries no sentence for that tile.
 *
 * `npm run ui:evidence-audit` fails a KPICardV2 with no `helpText`.
 */
import { DEFAULT_HM_RULES } from '../../config/hmRules';

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/** Velocity (pageHelp/reports.ts VELOCITY_PAGE_HELP.howItWorks). */
export const VELOCITY_TILE_HELP = {
  medianTimeToFill: 'Median time to fill runs from the req opening to the hire.',
  fillRate: 'Fill rate is filled reqs over eligible reqs in the date range: reqs that are closed, or open 30+ days as of today.',
  decayStart: 'Candidate decay groups decided offers by days in process and shows the accept rate of each group; Decay start is the first group whose accept rate drops more than 5% below the best group.',
} as const;

/** Data health (pageHelp/reports.ts DATA_HEALTH_PAGE_HELP.howItWorks). */
export const DATA_HEALTH_TILE_HELP = {
  hygieneScore: 'The hygiene score weighs the share of open reqs that are active (60%) and the share of the active candidates on those open reqs who are not stuck (40%), so candidates on on-hold or closed reqs never count toward it; with no open req in scope it is unknown.',
  trueTimeToFill: 'True time to fill is the median time to fill of the hires dated in the selected range, with zombie reqs and the reqs you exclude left out.',
  zombieReqs: 'Requisition health compares each open req to its last candidate activity on any date, as of today: a zombie req has had no candidate activity in 30+ days (it inflates time to fill and should be excluded or closed).',
  ghostCandidates: 'Ghost candidates are active candidates stuck 10 or more days on a req that is still open.',
} as const;

/** HM friction (pageHelp/reports.ts HM_FRICTION_PAGE_HELP). */
export const HM_FRICTION_TILE_HELP = {
  totalHiringManagers: 'Hiring managers with a req in range.',
  avgTimeTax: 'Two waits belong to the hiring manager. Feedback wait runs from an interview to its scorecard. Decision wait runs from the last interview to an offer or a rejection. Time tax is those two waits as a share of the whole cycle, so it needs both waits and at least one timed stage.',
  medianWait: 'Median wait is the middle of every completed wait: feedback wait (an interview to its scorecard) and decision wait (the last interview to an offer or a rejection). Waits still open, and decisions after a last interview with no recorded time, are left out.',
  fastHMs: 'A fast HM is one whose median decision wait is more than 10% shorter than the median across hiring managers; feedback speed does not count.',
} as const;

/** Hiring managers (pageHelp/commandCenter.ts HIRING_MANAGERS_PAGE_HELP; the first, second and fourth are the tiles\' own subtitles). */
export const HIRING_MANAGERS_TILE_HELP = {
  hiringManagers: 'Hiring managers with a req in range.',
  openRequisitions: 'Requisitions open today and opened by the range end.',
  pendingActions: `A candidate is waiting on a hiring manager in one of three ways. Feedback is due ${days(DEFAULT_HM_RULES.feedbackDueDays)} after an interview. A resume review is due after ${days(DEFAULT_HM_RULES.hmReviewDueDays)} in HM review. A decision is due after ${days(DEFAULT_HM_RULES.decisionDueDays)} at the final step. Past that, the action is overdue.`,
  activeCandidates: 'Candidates in an active stage.',
  feedbackDue: `Feedback is due ${days(DEFAULT_HM_RULES.feedbackDueDays)} after an interview. Past that, the action is overdue.`,
  reviewDue: `A resume review is due after ${days(DEFAULT_HM_RULES.hmReviewDueDays)} in HM review. Past that, the action is overdue.`,
  decisionDue: `A decision is due after ${days(DEFAULT_HM_RULES.decisionDueDays)} at the final step. Past that, the action is overdue.`,
} as const;

/** Offers (pageHelp/reports.ts OFFERS_PAGE_HELP; `offers` and `withinBand` also lean on the tile\'s subtitle). */
export const OFFERS_TILE_HELP = {
  offers: 'Offers come from offer events on each application: every offer extended in the selected range.',
  acceptRate: 'Accept rate is accepted offers over offers with a settled outcome; pending offers are excluded from the rate but counted in the total.',
  withinBand: 'Band position compares the offer amount to the requisition\'s min, mid and max. An offer is scored against its band only when it has an amount, a full band, and both are in the same known currency.',
  declinesWithoutReason: 'Declines with no reason recorded in the ATS hide the real driver.',
} as const;

/** Sourcers (the page's help drawer, sourcerHelp in SourcersTabV2; sourcers and waiting are the tiles\' drill-down descriptions). */
export const SOURCERS_TILE_HELP = {
  sourcers: 'Every sourced add in the range, and every sourced hire in it added earlier; the sourcers are the distinct names credited.',
  sourcedHires: 'Sourced applications (credited to the sourcer, on a sourcing channel) hired in the range, whenever they were added.',
  uncovered: 'Open reqs (after filters) with no sourced add in the range. They may still hold inbound applicants (including credited job-board applicants), referrals and applications on a sourcing channel that name no one.',
  added: 'An application credited to the sourcer whose channel is a sourcing one, on the day it was created in Greenhouse.',
  screened: 'Of the people added in the range, how many reached a recruiter screen or further by today (furthest stage).',
  hired: 'Of the people added in the range, how many were hired by today (a hire counts at every stage).',
  hiredInRange: 'Sourced applications hired in the range, whenever they were added: its own group of people, not the adds.',
  toFirstScreen: 'Days from the add to the recruiter\'s first screen. Slow here is on the recruiter, not the sourcer.',
  waiting: 'Active adds with no recruiter screen recorded yet.',
  screensSat: 'Screens and interviews held in the range with the sourcer on the panel, each counted once for them.',
} as const;

/** Interviewers (the page's help drawer, interviewerHelp in InterviewersTabV2; activeInterviewers is the tile\'s drill-down description). */
export const INTERVIEWERS_TILE_HELP = {
  activeInterviewers: 'Everyone who sat at least one panel in the date range.',
  interviews: 'Completed interview records from the ATS. A person\'s row counts the interviews they attended.',
  hours: 'The booked slot length. An interview held with no booked length counts at the interviewer\'s own median booked length for that stage, or the org\'s median when they have none.',
  booked: 'Interviews still on the calendar, by the week they fall in. Booked hours ahead are booked slot lengths only.',
  budgetUsed: 'Mean weekly hours over the last four weeks ÷ budget. Interviews of unknown length are left out; when every one is unknown, budget used is unknown.',
  scorecards: 'Owed = interviews sat. Submitted = a scorecard filed by the same person for the same candidate and interview step.',
  latency: 'Latency = hours from interview end to scorecard submission.',
  /** Hosted (the column, the Interviewer view's tile and the help drawer's definition): shown once some step is answered "No scorecard". */
  hosted: 'Steps marked "No scorecard" in Settings › Interview steps (a lunch, a meet and greet, a walk-out) that this person covered, held in the date range. They stay on the Interview Calendar as the record of who covered them, owe no scorecard, and are in no other figure on this page: not interviews, hours, booked load, scorecards, latency or skew.',
} as const;

/** Reschedules (the Reschedules view's help in InterviewersTabV2). */
export const RESCHEDULES_TILE_HELP = {
  movedOrRebooked: 'An interview is rescheduled when its start moved while booked, or when it was booked again after Greenhouse cancelled the earlier booking for the same application and interview step.',
  rebooked: 'Booked again after Greenhouse cancelled the earlier booking for the same application and interview step. Rebookings are counted once the sync has checked Greenhouse for cancellations.',
} as const;

/** Juicebox outreach (the Sourcers page's outreach definitions). */
export const OUTREACH_TILE_HELP = {
  contacted: 'People a Juicebox sequence started for in the week, Monday to Sunday in UTC. Final once the week ends.',
  replied: 'Replies so far from the people put into outreach in those weeks. People still in sequences stay in the base, so recent weeks keep rising.',
  interested: 'Replies Juicebox tagged positive, so far. Replies in scheduling are shown apart.',
  agentAuto: 'People a Juicebox sourcing agent put into outreach with no person approving.',
} as const;

/** On-track plan (pageHelp/plan.ts ON_TRACK_PAGE_HELP whatToLookFor; effortLeft is the tile\'s noEvidence). */
export const ON_TRACK_TILE_HELP = {
  bottleneck: 'The stage that sets the pace (the bottleneck).',
  // The two below are the tile\'s own noEvidence and the page help\'s "actions that move the date".
  effortLeft: 'Modelled hours summed over the stages in the plan below, not a count of records.',
  openActions: 'Actions that move the date, and who owns them.',
} as const;

/** Rebalancer pilot metrics (the tiles above the suggested moves). */
export const REBALANCE_METRICS_TILE_HELP = 'Pilot metrics count the decisions logged on this screen (accepted, rejected, deferred, and how fast), not candidates.';

/*
 * Ready for pages another wave owns (their tiles still lack helpText and are
 * listed in HELP_TEXT_PENDING in scripts/evidence-audit.js). Taken from the
 * page's help as above; the owner checks each against the page before use,
 * since the page's own tile subtitle may say it better.
 */

/** Quality top tiles (pageHelp/reports.ts QUALITY_PAGE_HELP.howItWorks). */
export const QUALITY_TILE_HELP = {
  firstTouch: 'Application to first touch is the median time from applying to first contact. Candidates with no first-contact date are left out.',
  betweenSteps: 'Time between steps is the median wait before each move from one stage to the next.',
} as const;

/** Recruiter page (pageHelp/commandCenter.ts recruiterPageHelp.howItWorks). */
export const RECRUITER_TILE_HELP = {
  hires: 'Hires, offers, weighted hires and the funnel are credited to the recruiter on the application (else the req\'s owner).',
  weightedHires: 'Weighted hires count each hire by its req\'s complexity.',
  offers: 'Offers are every offer extended in the range, credited to the recruiter on the application (else the req\'s owner).',
  offerAcceptRate: 'Offer accept rate is accepted offers over decided offers (accepted plus declined). Pending offers, and offers closed with no candidate decision, are left out of the rate.',
  openReqs: 'Open reqs, stalled reqs, aging and the requisitions table are the reqs this recruiter owns.',
  stalledReqs: 'Stalled reqs are open reqs this recruiter owns with no recent candidate activity, past the stalled-req threshold in Settings.',
} as const;

/** Source mix (pageHelp/reports.ts SOURCE_MIX_PAGE_HELP.howItWorks). */
export const SOURCE_MIX_TILE_HELP = {
  topHiringSource: 'The source with the most hires among candidates who entered the pipeline in the date range; each candidate counts once, under their recorded source.',
  totalCandidates: 'Every candidate who entered the pipeline in the date range counts once, under their recorded source.',
  lowestConversion: 'The channel with the lowest hire rate, read only over channels with 10 or more candidates.',
} as const;

/** Leader View (pageHelp/views.ts LEADER_VIEW_HELP). */
export const LEADER_TILE_HELP = {
  openRoles: 'Open roles are the roles the ATS marks Open, the same count as Open req status. Roles on hold are named beside the count and not counted.',
  needAttention: 'Roles that need attention: open, with candidates waiting in a stage longer than this workspace\'s own history, or no recorded stage movement past the workspace threshold.',
  inPipeline: 'Active applications on the open roles.',
  hires: 'Hires on the roles in scope, counted over the window named on the tile.',
  pendingStarts: 'Pending starts are hires whose start date on the accepted offer is still ahead, on any role in scope, open or closed: accepted, not started yet. The same count as Pending starts on Command Center\'s Starts panel. Greenhouse does not record whether someone showed up, so a start counts as started once its date arrives.',
  timeToFill: 'Time to fill is the median over roles filled in the last 12 months, measured from the opening the hire filled.',
  daysOpen: 'Days open is the median over open roles that have an opening date.',
} as const;

/** Open req status (pageHelp/views.ts OPEN_REQ_STATUS_HELP.whatYouSee). */
export const OPEN_REQ_STATUS_TILE_HELP = {
  openRoles: 'Every open requisition in scope. Paused (on-hold) roles and review queues are not counted in the totals.',
  needAttention: 'Open roles waiting longer than usual in a stage, or with no recent movement. It checks movement and stage aging; it is not a forecast of risk.',
  openings: 'Openings to fill are the openings still unfilled on the open roles, shown only where the ATS settles the count. Unknown is not zero.',
} as const;

/** Settings pages: configuration counts, not records. */
export const SETTINGS_TILE_HELP = {
  autoMatched: 'Counts the columns in your last import file that matched a built-in field name.',
  customMapped: 'Counts the columns in your last import file mapped by a custom alias.',
  skipped: 'Counts the columns in your last import file that were not imported.',
  statusValuesTotal: 'Counts the ATS status values seen in your requisitions. The tile counts status values, not candidates.',
  statusValuesMapped: 'Counts the ATS status values that have a canonical status. The tile counts status values, not candidates.',
  statusValuesUnmapped: 'Counts the ATS status values with no canonical status yet. Until mapped, these requisitions are not counted as open or closed.',
  pilotUsage: 'A count of capacity-planning sessions recorded in PlatoVue. It is product usage, not recruiting data: there are no candidates behind it.',
} as const;
