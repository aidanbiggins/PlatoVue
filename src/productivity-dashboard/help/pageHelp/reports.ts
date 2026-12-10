// Help for the report pages (Roles, Results, People, Process): Bottlenecks, HM friction,
// Offers, Quality, Source mix, Velocity and Data health.

import type { HelpContent } from '../../components/common/HelpDrawer';
import type { SubViewHelpContent } from '../../components/v2/SubViewHeader';
import { MIN_SAMPLE } from '../../services/expectedHiresService';
import { HM_LATENCY_BANDS, TIME_TAX_BANDS } from '../../components/v2/hm-friction/hmFrictionBands';
import { HYGIENE_SCORE_BANDS } from '../../types/dataHygieneTypes';
import { QUALITY_TARGETS } from './shared';
import { INTERVIEW_RECORDINGS_DATA_HEALTH_HELP } from './recordings';

const T = QUALITY_TARGETS;
const red = (pct: number) => Math.round(pct * T.falloutCriticalMultiple);

export const BOTTLENECKS_PAGE_HELP: HelpContent = {
  whatYouSee:
    'Where candidates wait longest in your hiring process, and which requisitions have broken their response targets. A stay that runs past its target is a breach. The page ranks the stages, adds up breaches by owner, and lists the reqs with the most.',

  howItWorks:
    'A stay starts when a candidate enters a stage and ends when they leave it, or runs to today if they are still there. Each stage has a response target (its SLA), set in Settings, Response targets; a stay longer than the target is a breach. Each stage also names an owner type (hiring manager, recruiter or TA ops), so every breach is credited to the person responsible for moving the candidate on. Stays are timed from stage-entry events in your ATS history or, for repeated CSV uploads, from the differences between snapshots. When too few candidates have a stage-entry event (under 50%), the page says it cannot track SLAs yet and points to Data health: import stage history from your ATS, or widen the date range (with CSV uploads, import a snapshot at least every 3 days). The stage medians the recorded events do support are on Overview, Pipeline health. When coverage is enough but no stay could be timed in the date range, the page says that instead. Only the requisitions and candidates in the master filters count.',

  whatToLookFor: [
    'Stages ranked at the top of Stages holding candidates longest: the biggest wait for the most people',
    'A breach rate of 50% or more at a stage (red): half the candidates there run past the target',
    'One owner with many breaches across several reqs',
    'Requisitions with several breaches, and the stage where the worst one happened',
  ],

  watchOutFor: [
    'A stay with no recorded stage entry has no start, so it is left out rather than guessed',
    'Targets are team expectations from Settings, not measured outcomes; a tight target makes more breaches',
    'A stage with few candidates can show a high breach rate from one or two long stays',
    'Holidays and out-of-office time stretch stays without anyone being slow',
  ],
};

export const HM_FRICTION_PAGE_HELP: HelpContent = {
  whatYouSee:
    'How long candidates wait on hiring managers, and what share of the hiring cycle that is. Four tiles: hiring managers with a req in range, average time tax, median wait (the middle of every completed wait) and fast HMs. Below them: the hiring cycle breakdown for each manager, the candidate decay curve, the stage latency heatmap and a table of every hiring manager.',

  howItWorks:
    'Two waits belong to the hiring manager. Feedback wait runs from an interview to its scorecard. Decision wait runs from the last interview to an offer or a rejection. Time tax is those two waits as a share of the whole cycle, so it needs both waits and at least one timed stage. A fast HM is one whose median decision wait is more than 10% shorter than the median across hiring managers; feedback speed does not count. Each chart\'s help mark says how it is drawn and what its colours mean.',

  whatToLookFor: [
    `Time tax over ${TIME_TAX_BANDS.red}% (red) or over ${TIME_TAX_BANDS.amber}% (amber), on the tile and in the table`,
    `Red rows on the heatmap: feedback slower than ${HM_LATENCY_BANDS.feedback.slow} hours or a decision slower than ${HM_LATENCY_BANDS.decision.slow} hours`,
    'Dots to the right and low on the decay curve: slow decisions and fewer offers accepted',
    'The same manager near the top of the cycle breakdown and red on the heatmap',
  ],

  watchOutFor: [
    `Grey heatmap rows have fewer than ${MIN_SAMPLE} waits: too few to call a pattern`,
    'A manager with no timed stage has no cycle and no time tax; the tile says how many',
    'A wait is only measured when the ATS dates the interview and the scorecard or decision',
    'A manager with few candidates swings a lot from one slow wait',
  ],
};

/**
 * Offers panels' own sentences in the page help, also behind each panel's
 * "?" (SectionHeaderV2 `help`), so the panel and the drawer say it once.
 */
/**
 * The offers still waiting on the candidate (useOffersOut, OffersOutTable,
 * computeExpectedHires): the "?" on Command Center's Offers out and on the
 * Offers page's Offers out now, and both pages' help.
 */
export const OFFERS_OUT_HELP = {
  list: `Every offer extended and still waiting on the candidate, whatever its offer date, soonest to lapse first: these are the next hires if they are closed. An offer past its expiry with no decision recorded reads Lapsed. Likely to accept is the accept rate of decided offers (accepted or declined) from the most specific history with at least ${MIN_SAMPLE} of them: by hiring manager, function, recruiter or region, else the whole org. These add up to Expected from offers.`,
  sent: 'An offer counts once it has a sent date in Greenhouse. A candidate in the Offer stage with nothing sent yet, such as an offer still being drafted or approved, is listed on its own line under the offers, not counted as an offer out.',
} as const;

export const OFFERS_PANEL_HELP = {
  bandPosition: `Band position compares the offer amount to the requisition's min, mid and max; each position's accept rate is in its bar's tooltip.`,
  acceptRateCuts: `By function, by month and by recruiter use the same rate, over offers extended in the range and credited to the recruiter the ATS names on the application; by month places each offer in the month it was extended.`,
  recruiterLists: `Top performers shows up to five recruiters at or above ${Math.round(T.acceptHealthy * 100)}% with 2 or more decided offers, highest first; Needs attention shows up to five under ${Math.round(T.acceptHealthy * 100)}%, lowest first.`,
  declineReasons: `Why candidates declined charts the reason recorded in the ATS when the candidate declined. The % view shows each reason's share of the declines that have a reason.`,
  terms: `Equity and sign-on bonus come from the offer form in the ATS: an offer includes equity when its equity amount is above zero, or when its equity type is anything other than a "no equity" label; it includes a sign-on bonus when the form says yes, or records an amount above zero. The Equity chart groups the offers that included equity by election type, and the Sign-on bonuses chart by amount. The % view shows each group's share of the offers that included that term.`,
  jobFamily: `In the job family table, Both and Neither count only offers with both terms recorded.`,
};

export const OFFERS_PAGE_HELP: SubViewHelpContent = {
  description:
    'First, every offer still waiting on the candidate, whatever its offer date (the date range does not apply there), soonest to lapse first. Then every offer extended in the selected range, where it landed against the role\'s comp band, whether the candidate accepted, and the reason recorded when they declined. The accept rate is also cut by function, by month and by recruiter.',
  howItWorks:
    `Offers out now: ${OFFERS_OUT_HELP.list} ${OFFERS_OUT_HELP.sent} Offers come from offer events on each application. ${OFFERS_PANEL_HELP.bandPosition} Accept rate is accepted offers over offers with a settled outcome; pending offers are excluded from the rate but counted in the total. A hire counts as accepted even when the ATS has no acceptance date. ${OFFERS_PANEL_HELP.acceptRateCuts} ${OFFERS_PANEL_HELP.recruiterLists} ${OFFERS_PANEL_HELP.declineReasons} ${OFFERS_PANEL_HELP.terms} ${OFFERS_PANEL_HELP.jobFamily} Offers whose form did not record a term are counted as "not recorded", never as none.`,
  whatToLookFor: [
    'Accept rate below 80%, which usually points at comp or timing',
    `A function, a month or a recruiter under ${Math.round(T.acceptHealthy * 100)}% (red under ${Math.round(T.acceptCritical * 100)}%)`,
    'Offers landing below band on roles that decline often',
    'One decline reason dominating the chart',
    'Whether offers with equity or a sign-on bonus are accepted more often than offers without',
    'Which job families take stock and which take the cash bonus',
  ],
  watchOutFor: [
    'An offer is scored against its band only when it has an amount, a full band, and both are in the same known currency; anything else is "Not comparable", and its drawer says which of those is missing',
    'Declines with no reason recorded in the ATS hide the real driver',
    'Small ranges make the accept rate swing on a single offer; the recruiter lists rank only recruiters with 2 or more decided offers',
    'Equity amounts are in whatever unit the ATS field holds (shares or a dollar value); they are compared within a type, never added across types',
    'When none of the offers in range can be scored against a band (each lacks an amount, a band, or a single known currency) and none records equity or a sign-on bonus, the Within band tile and the band panel are hidden, and one notice replaces the equity and sign-on panels; they appear once offers are re-pulled with those fields mapped. When only one of equity or sign-on is missing, that panel says "not recorded" and the fix is the same: re-pull the offers with that field mapped',
  ],
};

/**
 * The page help's own sentences for a Quality panel (Late-stage fallout),
 * shown again behind that panel's "?" (SectionHeaderV2 `help`). One wording,
 * one place: QUALITY_PAGE_HELP reads them from here.
 */
export const QUALITY_PANEL_HELP = {
  lateStageFallout:
    'Late-stage fallout is the share of a group lost at one step: of candidates who reached onsite, the share the company rejected there; of the decided offers (accepted plus declined) among offers extended in the range, the share the candidate declined (a withdrawal date on the application on or after the offer, with no acceptance, counts as declining; offers still pending and offers closed with no candidate decision are named beside it, not in it), and, of every offer extended, the share with a withdrawal dated on or after the offer that is not counted as a decline: after accepting, or dated only by a stage move to Withdrew. A withdrawal with no date at all is in neither: nothing shows it came after the offer, and the card says how many there are.',
};

export const QUALITY_PAGE_HELP: HelpContent = {
  whatYouSee:
    'Where candidates drop out late in the process, and how long they wait to hear back. Offer acceptance, by function, month and recruiter, lives on the Offers page.',

  howItWorks:
    `Every number is counted over the date range, on the requisitions the master filters allow. ${QUALITY_PANEL_HELP.lateStageFallout} Offer acceptance is accepted offers over decided offers (accepted plus declined). Application to first touch is the median time from applying to first contact; time between steps is the median wait before each move from one stage to the next.`,

  whatToLookFor: [
    `Onsite rejections over ${T.onsiteRejectPct}% of candidates who reached onsite (red over ${red(T.onsiteRejectPct)}%).`,
    `Offer declines over ${T.offerDeclinePct}% of offers (red over ${red(T.offerDeclinePct)}%), and dated withdrawals after an offer that are not declines over ${T.offerWithdrawPct}% (red over ${red(T.offerWithdrawPct)}%).`,
    `Waits over ${T.waitTargetHours / 24} days (${T.waitTargetHours} hours) to first touch or between steps; red over ${T.waitCriticalHours / 24} days (${T.waitCriticalHours} hours).`,
  ],

  watchOutFor: [
    'A rate over a handful of offers swings widely.',
    'Pending offers are left out of every acceptance rate until they are accepted or declined.',
    'Candidates with no first-contact date are left out of the first-touch median.',
  ],
};

/**
 * The three per-source charts' own sentences (SourceEffectivenessTabV2): the
 * "?" beside each chart title, and the same words in the page's help below.
 * Candidates by source reads the Total candidates tile's rule (SOURCE_MIX_TILE_HELP).
 */
export const SOURCE_MIX_PANEL_HELP = {
  // calculateSourceEffectiveness: recruited hires only (isRecruitedHire, determineIsRecruited).
  hires: 'Hires by source counts the candidates who entered the pipeline in the date range and were hired, whenever, under each one\'s recorded source. A hire with no recorded recruiting stage or contact, from an internal, rehire or unknown source, is left out.',
  // minCandidatesForChart: 1 under 50 candidates in all, else 3.
  hireRate: 'Hire rate by source is a source\'s hires divided by its candidates who entered the pipeline in the date range. With 50 or more candidates in all, sources with fewer than 3 are left off this chart.',
} as const;

export const SOURCE_MIX_PAGE_HELP: HelpContent = {
  whatYouSee:
    'Which sourcing channels produce hires, and which only produce volume. Three tiles lead: the top hiring source, total candidates, and the channel with the lowest conversion. Below them: hires, candidates and hire rate by source, the source performance table, and how each source passes through the funnel.',

  howItWorks:
    `Group by Channel folds your ATS sources into normalized channels (job boards, careers site, referrals, agency, sourced); Group by Source shows each source as your ATS names it. Every candidate who entered the pipeline in the date range counts once, under their recorded source. ${SOURCE_MIX_PANEL_HELP.hires} ${SOURCE_MIX_PANEL_HELP.hireRate} Candidates per hire is the volume a channel needs for one hire; lower is better. The benchmark average is candidates per hire across the channels that count as channels (Unknown and Internal are left out). The vs average column is each channel against that average, rounded; a channel at the average reads 0%. Mirage: a channel needing over 50% more candidates per hire than the average, or 10 or more candidates and no hire. Efficient: over 25% fewer candidates per hire than the average, with 5 or more hires. Offer accept rate is accepted over decided offers; a hire counts as accepted even when the ATS has no acceptance date. In the pass-through table, each cell is the share of that source's candidates who reached the stage and then moved past it (passed over entered); the Offer column is the same rule for that source (accepted over decided, with pending and closed offers named beside it) and only rates under 70% are tinted, so the stage where a source loses people stands out. Every number opens the candidates it was counted from.`,

  whatToLookFor: [
    'A Mirage badge: lots of activity, few hires',
    'An Efficient badge: fewer candidates per hire than average, with enough hires to trust',
    'The lowest conversion tile, read only over channels with 10 or more candidates',
    'A tinted cell in the pass-through table: the stage where that source loses people',
    'A high-volume source with a low hire rate: it costs recruiter time at the screen',
  ],

  watchOutFor: [
    'Volume without conversion wastes recruiter time',
    'A source can be strong for some roles and weak for others; filter by function or level to see',
    'A candidate carries one recorded source; where the ATS recorded none, they sit under Unknown',
    'New sources need time before their hires show',
    'Small counts make rates swing; the badges need 10 candidates or 5 hires for that reason',
  ],
};

/**
 * The page help's own sentences for each Velocity panel (Decay analysis, Fast
 * vs slow hires, Workload vs hiring speed), shown again behind that panel's
 * "?" (SectionHeaderV2 `help`). One wording, one place: VELOCITY_PAGE_HELP
 * reads them from here.
 */
export const VELOCITY_PANEL_HELP = {
  decayAnalysis:
    'Candidate decay groups decided offers by days in process and shows the accept rate of each group; Decay start is the first group whose accept rate drops more than 5% below the best group. Requisition decay groups reqs by days open and shows the fill rate of each.',
  fastVsSlow:
    'Fast vs slow hires ranks the reqs with a hire by time to hire (application to hire, the fastest hire on each req) and compares the fastest 25% with the slowest 25% on things like source mix, interviews per hire and hiring-manager response.',
  workload:
    'Workload vs hiring speed asks whether recruiters with more open reqs take longer to hire: for each hire in the date range it counts the reqs the recruiter had open at that time, then compares the median time to hire (application to hire) across workload buckets. It needs 10 hires with a measurable time, and at least two workload groups with 3 or more hires each; with fewer the panel says so instead of a finding.',
};

export const VELOCITY_PAGE_HELP: HelpContent = {
  whatYouSee:
    'How long hiring takes, and where speed changes the outcome. Three tiles lead: median time to fill, the fill rate, and the day in process when offers start to be declined more. Below them: the two decay charts (offer acceptance by days in process, and fill rate by days open), fast reqs against slow ones, workload against hiring speed, and a link to run hiring scenarios. The offer accept rate lives on the Offers page, and Pipeline health on Overview.',

  howItWorks:
    `Median time to fill runs from the req opening to the hire. Fill rate is filled reqs over eligible reqs in the date range: reqs that are closed, or open 30+ days as of today. ${VELOCITY_PANEL_HELP.decayAnalysis} ${VELOCITY_PANEL_HELP.fastVsSlow} ${VELOCITY_PANEL_HELP.workload} Every number opens the rows it was counted from.`,

  whatToLookFor: [
    'A Decay start early in the process: offers made after that day are declined more often',
    'A Requisition decay curve that falls as reqs age: reqs open longer are filled less often',
    'The factors where fast and slow reqs differ most, in the Fast vs slow table',
    'A positive link between workload and time to hire: heavier loads hiring slower',
  ],

  watchOutFor: [
    'Candidate decay needs 10 decided offers with a known time in process, and Requisition decay 10 reqs; below that the page says so instead of drawing a curve',
    'Fast is not always better: the fast cohort may hold easier roles',
    'A link between workload and speed is not proof that workload causes it',
    'A hire with no application or first-contact date has no time to hire and is left out, never guessed',
    'The date range sets which hires, offers and reqs are counted; widen it to grow the samples',
  ],
};

/**
 * The page help's own sentences for each Data health panel (Requisition
 * health, Ghost candidates, Stage history coverage, Interviews recorded by
 * scorecard only, Date sequence issues), shown again behind that panel's "?"
 * (SectionHeaderV2 `help`). One wording, one place: DATA_HEALTH_PAGE_HELP
 * reads them from here.
 */
export const DATA_HEALTH_PANEL_HELP = {
  requisitionHealth:
    'Requisition health compares each open req to its last candidate activity on any date, as of today: a zombie req has had no candidate activity in 30+ days (it inflates time to fill and should be excluded or closed), a stalled req none in 14–30 days (it needs recruiter or hiring manager follow-up), and an at-risk req has been open 120+ days with fewer than 5 candidates. Select a row to see the candidates still in play on that req. The date range only picks which reqs are in scope (open at some point in it). On-hold reqs are not assessed: they are listed apart, carry no status, and are left out of the counts and the hygiene score.',
  ghostCandidates:
    'Ghost candidates are active candidates stuck 10 or more days on a req that is still open; candidates on closed or filled reqs are left out, since there is nothing left to unstick.',
  stageHistoryCoverage:
    'Stage history coverage counts, per stage, how many entries came from a real event versus how many were inferred from a later stage; stages with a gap come first, and fully recorded stages follow in grey.',
  recordedByScorecard:
    'Interviews recorded by scorecard only are interviews in the last 30 days, by the day the scorecard names (or its filing when the card names no day), that were never booked in the Greenhouse scheduler, grouped by the interviewer who filed the card; they show whether or not the organization counts them as held, and each shows on the Interview calendar as Recorded by scorecard, not scheduled in Greenhouse.',
  dateSequence:
    'Date sequence issues lists the records whose source timestamps contradict each other, one rule per row; select a rule to list its records.',
};

export const DATA_HEALTH_PAGE_HELP: SubViewHelpContent = {
  description:
    'Where the data behind every other tab is thin or contradictory: requisitions nothing has happened on, candidates stuck in a stage, stages with no recorded entry event, and timestamps that disagree with each other.',
  howItWorks:
    `${DATA_HEALTH_PANEL_HELP.requisitionHealth} ${DATA_HEALTH_PANEL_HELP.ghostCandidates} The hygiene score weighs the share of open reqs that are active (60%) and the share of the active candidates on those open reqs who are not stuck (40%), so candidates on on-hold or closed reqs never count toward it; with no open req in scope it is unknown. ${DATA_HEALTH_PANEL_HELP.stageHistoryCoverage} True time to fill is the median time to fill of the hires dated in the selected range, with zombie reqs and the reqs you exclude left out. ${DATA_HEALTH_PANEL_HELP.recordedByScorecard} ${DATA_HEALTH_PANEL_HELP.dateSequence} Juicebox outreach data says when Juicebox last synced, how many weeks PlatoVue holds, and which Juicebox users match no PlatoVue person by email; it never feeds the hygiene score. ${INTERVIEW_RECORDINGS_DATA_HEALTH_HELP} It never feeds the hygiene score either.`,
  whatToLookFor: [
    `A hygiene score below ${HYGIENE_SCORE_BANDS.fair}`,
    'Zombie reqs to close or exclude from time to fill, and stalled reqs to chase',
    'Stages with coverage under 70%, whose durations cannot be trusted',
    'A large gap between true and raw time to fill',
  ],
  watchOutFor: [
    'Inferred stage entries carry no timestamp, so they add nothing to stage durations',
    'Excluding a req from time to fill changes that metric everywhere',
    'Req health is as of today: narrowing the date range changes which reqs are in scope, not how long they have been idle',
    'A dash in Date sequence issues means the rule had nothing to check, not that it passed',
    'An interview recorded by scorecard only is dated by the day the scorecard names, never by a clock time; one with no interview day is dated by its filing',
    'A Juicebox week marked Not synced is unknown, not zero.',
  ],
};
