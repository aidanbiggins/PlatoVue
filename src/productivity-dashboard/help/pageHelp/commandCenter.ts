// Help for the Command Center, Overview, Recruiter, Productivity and Hiring
// managers pages. The same objects the pages' help drawers show.

import type { HelpContent } from '../../components/common/HelpDrawer';
import type { SubViewHelpContent } from '../../components/v2/SubViewHeader';
import { ACCEPT_RATE_TARGET } from '../../types/kpiTargets';
import { shortcutsFor } from '../../components/v2/keyboardShortcuts';
import { DEFAULT_HM_RULES } from '../../config/hmRules';
import { QUALITY_WEEKS, RECENT_WEEKS } from '../../types/recruiterProductivityTypes';
import { DEFAULT_WORKLOAD_CONFIG } from '../../types/workloadTypes';
import { ENTITY_PANEL_HELP } from './entities';
import { helpText, type PanelHelp } from '../panelHelp';
import { openReqThresholds } from '../../services/openReqThresholds';
import { ABANDONED_STAGE_DAYS } from '../../services/reqHealthService';
import { DEFAULT_HYGIENE_SETTINGS, reqHealthSettingsFor } from '../../types/dataHygieneTypes';
import { STALE_ACTION_DAYS } from '../../types/commandCenterTypes';
import { TARGET_STATE_LABEL } from '../../components/v2/targetVocabulary';
import { OFFERS_OUT_HELP } from './reports';
import { AGENT_CREDIT_NOTE, HEALTH_SCORE_HELP, KPI_DEFINITIONS, OUTLOOK_TITLE, PRIORITY_SCALE, HM_BOTTLENECK_RULE, QUALITY_TARGETS, STALLED_SEVERITY_RULE, stalledRule } from './shared';

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/**
 * Command Center panels' own sentences: the "?" beside each panel title, and
 * the same words in the page's help below.
 */
export const COMMAND_CENTER_PANEL_HELP = {
  // isUrgentAction / isStaleAction (commandCenterService) and waitingOn (ActionsPanelSection).
  actions: `${PRIORITY_SCALE}. Urgent means a P0 not yet ${STALE_ACTION_DAYS} days overdue. An action ${STALE_ACTION_DAYS}+ days overdue is marked stale. Waiting on lists the hiring managers and recruiters the actions wait on, most urgent first: a name opens all their actions, the red count only the urgent ones.`,
  // createBottlenecks (commandCenterHelpers): a row only past its line. The
  // time-to-fill line is a fixed 45 days there, not the org's target.
  bottlenecks: `A row shows only when something is off. Zombie reqs: any open req with no candidate activity for ${DEFAULT_HYGIENE_SETTINGS.zombieThresholdDays}+ days. Stalled reqs (no candidate activity for ${stalledRule()}): ${STALLED_SEVERITY_RULE}; 2 or fewer are not listed. Time to fill: a median over 45 days. Offer accept rate: under ${Math.round(QUALITY_TARGETS.acceptHealthy * 100)}%, critical under ${Math.round(QUALITY_TARGETS.acceptCritical * 100)}%. Hiring managers who own a req in your filters: ${HM_BOTTLENECK_RULE}.`,
} as const;

const OPEN_REQ_DEFAULTS = openReqThresholds(undefined);

/**
 * The first visit's "Roles that need you" (FirstVisitRoles, in the Where to
 * start card): its "?" and its part of the page's help. The list is the
 * phone's Today list (phoneBriefService attentionRoles, cut at
 * BRIEF_LIST_TOP); the rules are Open Req Status's, at their defaults.
 */
export const FIRST_VISIT_ROLES_HELP: PanelHelp = {
  lead: 'The open roles that need a move first, by the Open Req Status rules.',
  points: [
    `A role is listed when no application has moved stage in ${OPEN_REQ_DEFAULTS.movementBusinessDays} weekdays, or a stage's median wait runs past ${OPEN_REQ_DEFAULTS.stageAgeRatio}× its usual time.`,
    'Most candidates waiting past the usual time first, then the weakest pipeline. The phone\'s Today lists the same roles.',
    'A line opens who is waiting, close to an offer or parked, and the role\'s openings. The count opens every role listed.',
  ],
  details: [
    `The weekdays and the ratio are this workspace's Open Req Status settings; ${OPEN_REQ_DEFAULTS.movementBusinessDays} and ${OPEN_REQ_DEFAULTS.stageAgeRatio}× are the defaults.`,
    `Parked: ${ABANDONED_STAGE_DAYS} days or more in the stage with nothing booked.`,
    'Paused roles and review queues are left out.',
    'While Greenhouse is still sending interviews, no role is listed: missing interviews would hide the waits.',
    'For roles synced from Greenhouse only the stage-wait rule applies: Greenhouse keeps first sightings, not every stage move, so a quiet stretch is not proof nothing moved.',
  ],
};

/**
 * The page's help, in the four-section format every other page uses. Built
 * only from rules the page and its tiles already state (the Hires drawer,
 * the runway's help, the tiles' help text, the bottleneck and priority rules
 * in this file); no rule is new here. The
 * time-to-fill target is the org's configured one, as the Health tile and
 * the brief grade it.
 */
export function commandCenterHelp(ttfTargetDays: number): SubViewHelpContent {
  return {
    whatYouSee: `The home screen for recruiting: hires in the selected range against the prior period, the offers out (the next hires, if they are closed), the ${OUTLOOK_TITLE} (the hiring runway), the health tiles, the pipeline, bottlenecks, team capacity and the action queue. Every number opens the rows it was counted from.`,
    howItWorks: `The Hires panel's ? says how a hire is dated. The prior period is the same number of days immediately before the range, cut at the days elapsed so far while the range is still running. Offers out: ${OFFERS_OUT_HELP.list} The hiring runway asks whether the screening being done will produce the hires needed: pace, cohort yield, screen-to-hire lag and the candidates already past the screen, over the horizon.`,
    whatToLookFor: [
      `Median time to fill: median days from the opening a hire filled to their hire date. Target ${ttfTargetDays} days or less (this org's configured target).`,
      `Offer accept rate: accepted divided by decided offers (accepted + declined) among offers extended in the selected period. Target ${ACCEPT_RATE_TARGET}% or more (a PlatoVue default).`,
      `Stalled reqs: open reqs (the ATS marks them Open) with no candidate activity for ${stalledRule()}, out of all open reqs. Reqs on hold are named beside the count and not counted. ${STALLED_SEVERITY_RULE}.`,
      'Open reqs: the reqs the ATS marks Open, the same count as every other page. Open reqs that look finished (every opening hired, or no activity for a long time) stay in the count and are noted under it: close them in Greenhouse.',
      'Offers out: the line at the top of the page counts the lapsed offers. Chase each one, or close it in Greenhouse.',
      `Offers out: ${OFFERS_OUT_HELP.sent} That line reads "at Offer, nothing sent yet", by the same rule as Productivity’s “Offer stage, nothing sent”.`,
      'Hiring runway: Short means the hires due inside the horizon fall below the openings, and by how many.',
      `Actions: ${COMMAND_CENTER_PANEL_HELP.actions}`,
      `Bottlenecks & risks: ${COMMAND_CENTER_PANEL_HELP.bottlenecks}`,
      `Roles that need you (first visit, in the Where to start card): ${helpText(FIRST_VISIT_ROLES_HELP)}`,
      'Pipeline funnel: candidates who applied in the range, counted at every stage they reached or passed; the Cohort/Today switch changes the population to everyone in the pipeline today. Its "of them, hired" are those applicants hired whenever it happened, so it differs from Hires, which counts hires dated in the range.',
    ],
    watchOutFor: [
      'Hires whose requisition reported no open date on or before the hire are counted as not measured, never guessed.',
      'Offers still open are not counted in the accept rate. The funnel\'s Offer step and Pipeline health use the same rule (accepted over decided offers) and print the pending and closed offers beside it.',
      'Reqs with no opening date are counted separately in Median days open, never guessed.',
      'Until every hire on record has loaded, the Hires panel says so and draws no average or trend.',
    ],
    shortcuts: shortcutsFor('Command Center', ['⌘K / Ctrl+K', '⌘B / Ctrl+B']),
  };
}

/**
 * Overview panels' own sentences in the page help, also behind each panel's
 * "?" (SectionHeaderV2 `help`), so the panel and the drawer say it once.
 */
export const OVERVIEW_PANEL_HELP = {
  weeklyFunnel: 'Weekly funnel activity: click or tap a week to open its people. Weeks are counted whole, so the first and last weeks can reach past the date range; an open dot marks them.',
  // OverviewTabV2's HELD / ENTERED definitions, which the fact pack also carries.
  interviewSeries: 'Screens, HM screens and onsites show the candidates who entered the stage, the interviews held there, or both (held solid, entered dotted). Entered counts the candidates moved into the stage that week, once per move into it. An interview counts as held when Greenhouse marked it complete or a scorecard was filed for it; it counts once, in the week of its first sitting, even when it was split over several days. Screens done without a Greenhouse interview record are not counted. Entered and held in the same week are different people, so the two are not a conversion rate.',
  productivityTrend: 'Weighted hires per open req, by week: each week\'s weighted hires divided by the reqs open that week. It uses the same whole weeks as the funnel, so a first or last week that reaches past the date range holds only part of a week\'s hires, and its trend includes that week.',
  // pipelineBenchmarkService: stays and conversions over every candidate on
  // the reqs matchesFilters allows (no date check); only time to fill reads
  // the range. Grades: getPerformanceStatus, named as targetVocabulary does.
  pipelineHealth: `Pipeline health: each stage card shows the median days candidates stayed in the stage and the share who reached the next stage, against the targets set with the gear; on the Offer card the share is accepted over decided offers (accepted plus declined). The stage cards read every candidate on the reqs in your filters, whatever the date range; only median time to fill uses the range, over the hires dated in it. A value at or better than its target reads ${TARGET_STATE_LABEL.meets}; up to halfway from the target to its max (or min) ${TARGET_STATE_LABEL.near}; up to the max ${TARGET_STATE_LABEL.behind}; past it ${TARGET_STATE_LABEL.critical}.`,
  // Who is on the board: collectRecruiterRowIds + isOnRecruiterBoard.
  leaderboard: 'The recruiter leaderboard lists recruiters credited with a hire or offer in the range, and recruiters who own an open req with req load or outreach in the range.',
};

/**
 * The Overview's help drawer. The Stalled reqs line is the tile's own band
 * (reqHealthSettingsFor + stalledRule), so it follows the configured threshold.
 */
export function overviewPageHelp(stalledReqDays: number): SubViewHelpContent {
  const s = reqHealthSettingsFor(stalledReqDays);
  const stalledSubtitle = `No candidate activity ${s.stalledThresholdDays}–${s.zombieThresholdDays - 1} days`;
  return {
    description: 'Hiring results for the selected period, and how each recruiter contributed. Every number follows the filters, and the date range except Pipeline health\'s stage cards and the health score built on them, and Stalled reqs, which counts open reqs as of today. Every number opens the rows it was counted from.',
    // One-line definitions, in the words the tiles and the cards already
    // use, then how the charts and the leaderboard count: the screen keeps
    // the numbers, the legends and the notices, and the rules live here.
    howItWorks: [
      `Weighted hires: ${KPI_DEFINITIONS.weighted_hires}`,
      'Weighted output per req: each recruiter\'s weighted hires plus half of their weighted offers, divided by the reqs they had active in the period plus one, averaged over the recruiters on the board.',
      `Health score: ${HEALTH_SCORE_HELP}`,
      `Offer accept rate: ${KPI_DEFINITIONS.accept_rate}`,
      // The panels' own sentences (OVERVIEW_PANEL_HELP), also behind their "?".
      OVERVIEW_PANEL_HELP.weeklyFunnel,
      OVERVIEW_PANEL_HELP.interviewSeries,
      OVERVIEW_PANEL_HELP.productivityTrend,
      OVERVIEW_PANEL_HELP.pipelineHealth,
      OVERVIEW_PANEL_HELP.leaderboard,
    ].join(' '),
    whatToLookFor: [
      // The pills need a prior period inside the data; a line under the
      // tiles says when there is none.
      'Pills under each number show the change vs the prior period, red when it moved the wrong way. They appear once the data covers two periods.',
      // The tile's own band (reqHealthSettingsFor + stalledRule).
      `Stalled reqs: open reqs with ${stalledSubtitle.charAt(0).toLowerCase()}${stalledSubtitle.slice(1)}`,
      // The one accept-rate target the tile and the Command Center grade on.
      `Offer accept rate under ${ACCEPT_RATE_TARGET}%, the target the Command Center grades it on: candidates are declining offers`,
      // The bands pipelineBenchmarkService grades the score on.
      'Health score under 80 reads On track, under 60 Behind, under 40 Critical',
      'Stage cards in amber or red: a median or pass rate past its tolerance',
      'Recruiters low on the leaderboard with many open reqs',
    ],
    watchOutFor: [
      'A short date range has few hires, so one hire moves a rate a lot',
      'The Unattributed row holds outcomes credited to someone who owns no req; it is nobody\'s workload',
      'Weighted hires count each hire by its req\'s complexity, so they differ from the plain hire count',
    ],
  };
}

/**
 * Recruiter panels' own sentences: the "?" beside each panel title on the
 * Recruiter page, and the same words in the page's help below.
 */
/** The Recruiter page's screen-time tiles, said once: each tile's tip and the panel's "?" read them. */
const RECRUITER_SCREENS_A_WEEK = `Screens a week is the median week of screens this recruiter sat in the last ${DEFAULT_WORKLOAD_CONFIG.screenObservationWeeks} full weeks (held, or recorded by a scorecard when never booked), as Capacity measures it.`;
const RECRUITER_SCREEN_HOURS = "Screen hours a week prices each of those screens at its booked length, or an estimate from booked screen lengths when it had none, plus the capacity model's review and scheduling minutes around each screen; the estimated part is shown apart.";

export const RECRUITER_PANEL_HELP = {
  productivityTrend: "Weighted hires per open req divides each week's weighted hires by the reqs open that week.",
  stageConversion: 'Stage conversion takes the candidates who entered each stage in the date range and shows the share who later reached the next one: a candidate with no record of the next stage (skipped or not logged) counts as not passing, and an offer still out counts as not hired yet.',
  timeAttribution: "Where time is going needs one recruiter. Each wait is a median over the waits on the reqs they own that started in the date range. Lead to first action, screen to submittal and offer to hire must also end in it, so a long wait still running at the end of a range counts in neither period. Feedback and decision waits count as HM friction counts them: an interview in the range answered by a scorecard filed at any time, and the last interview held in the range with its decision in it. The pill compares the prior period of the same length, once both periods have at least 5 waits. The team line is the same median over every req in your filters (the team Stage conversion compares with), each wait counted once, never the recruiters' medians averaged. Each number opens its waits.",
  // calculateWeeklyActivity (recruiter-detail/weeklyActivity.ts) over the
  // candidates activityRecruiterCandidates picks; the drawer line says the same.
  weeklyActivity: 'Weekly activity volume shows each week of the date range, or the last 12 weeks when no range is set. Screens held are the screens this recruiter sat (for the whole team, every screen on the reqs in your filters, whoever sat it), booked and held or recorded by a scorecard when never booked, each in the week of its first sitting. Entered HM screen counts each candidate once, in the week they first moved into HM screen, and Hires counts each hire in its hire week. For one recruiter, those are the candidates credited to them; for the whole team, every candidate on the reqs in your filters.',
  // useRecruiterOutreach: one recruiter, the master range's UTC weeks, matched by email.
  outreach: `Outreach shows the people this recruiter put into Juicebox outreach in the date range's weeks (Monday to Sunday, UTC), matched to them by email only. Replies are counted so far. ${AGENT_CREDIT_NOTE} Juicebox is not linked to Greenhouse candidates, so no rate is drawn between this outreach and screens or hires.`,
  reqAging: 'Req aging counts the open reqs this recruiter owns (the whole team\'s when no one is picked) by days open as of today, whatever the date range. A req with no opened date is not aged, and the panel says how many. The % view shows each bucket\'s share of the aged reqs.',
  // One recruiter's 1:1 panels. Scorecards and Needs a move are today's
  // pipeline on the roles they own; screen time is the capacity model's
  // observed load. Their pass-through rates are Stage conversion's.
  scorecards: "Scorecards are today's pipeline, not the date range: the yes and no cards on candidates still in play on the open roles this recruiter owns, grouped by the stage each candidate is in now. Each interviewer's latest card at each interview stage counts once (one person who interviewed at two stages counts twice); strong yes counts as yes and definitely not as no; no decision is not a vote, and a card still owed is not a no. The share is yes cards over yes and no cards. All open roles is the same over every open role in your filters other than Recruiters, theirs included. Review queues and paused roles are left out.",
  screensAWeek: RECRUITER_SCREENS_A_WEEK,
  screenHours: RECRUITER_SCREEN_HOURS,
  screenTime: `${RECRUITER_SCREENS_A_WEEK} ${RECRUITER_SCREEN_HOURS} Team median is the middle recruiter: each recruiter's own figure, theirs included, one per person. The weeks below are Productivity's last ${RECENT_WEEKS} weeks: screens they sat, and HM screens and full loops (onsites and finals) held for candidates credited to them, each counted once in the week of its first sitting; this week counts so far. A recruiter's own hours in onsites are not measured: onsite time belongs to the interviewers, so there is no onsite-hours figure.`,
};

/** What each "Where time is going" wait measures: the tip on its tile. */
export const RECRUITER_WAIT_HELP = {
  leadToFirstAction: 'Median time from a candidate being added to one of these reqs (applied, referred or sourced) to the first thing the ATS logged on them after that, other than a move into Lead or Applied, which records their arrival rather than an action.',
  screenToSubmittal: "Median time from a candidate entering Screen to entering HM screen on these reqs.",
  feedbackLatency: 'Median time from an interview on these reqs to its first scorecard.',
  decisionLatency: "Median time from a candidate's last interview held on these reqs to the offer or rejection after it. A last interview recorded only by a scorecard has no time, so it is left out.",
  offerToHire: 'Median time from an offer going out to the hire date.',
} as const;

export function recruiterPageHelp(stalledReqDays: number): HelpContent {
  return {
    whatYouSee:
      'Workload, outcomes and pipeline health for one recruiter or the whole team. Eight tiles: hires, weighted hires, offers, offer accept rate, open reqs, stalled reqs, screen yield and weighted output per req. With one recruiter open, the page answers a 1:1 next: Needs a move and Close to offer on the roles they own, Scorecards for how their candidates do in interviews, time on screens and onsites, and their requisitions. Below that: weighted hires per open req by week, weekly activity, the funnel and req aging, and where time is going (one recruiter at a time). With the whole team, the requisitions table comes last.',
    // Two rules, said as two: outcomes follow the credited recruiter
    // (getCandidateRecruiterId), req counts follow ownership. The Hires
    // tile says "Credited to this recruiter"; the help has to agree.
    howItWorks:
      `Hires, offers, weighted hires and the funnel are credited to the recruiter on the application (else the req's owner). Open reqs, stalled reqs, aging and the requisitions table are the reqs this recruiter owns. Hires count on their hire date; for the whole team the Hires tile counts every hire in your filters, Unattributed included, as Command Center does. Weighted hires count each hire by its req's complexity. A stalled req has had no candidate activity for ${stalledRule(reqHealthSettingsFor(stalledReqDays))}. Screen yield is the share of judged screens that moved the candidate to HM screen or beyond. Weighted output per req is weighted hires plus weighted offers (an offer counts for less than a hire), divided by the reqs active in the period plus one; for the whole team it is the average of each recruiter's figure (the Unattributed row is left out). A recruiter opened from a link or a name is the one shown, whatever the Recruiters filter holds; when your filters hold nothing for them, the page says so instead of showing the team. With one recruiter open, the Offers tile adds the offers credited to them still waiting on the candidate, whatever their offer date, as Command Center's Offers out counts them. Needs a move and Close to offer read the open roles the recruiter owns, in the master filters other than Recruiters, while the tiles follow credit. ${ENTITY_PANEL_HELP.needsAMove} ${ENTITY_PANEL_HELP.closeToOffer} ${RECRUITER_PANEL_HELP.scorecards} ${RECRUITER_PANEL_HELP.screenTime} ${RECRUITER_PANEL_HELP.productivityTrend} ${RECRUITER_PANEL_HELP.weeklyActivity} ${RECRUITER_PANEL_HELP.stageConversion} ${RECRUITER_PANEL_HELP.reqAging} ${RECRUITER_PANEL_HELP.timeAttribution} ${RECRUITER_PANEL_HELP.outreach}`,
    whatToLookFor: [
      "A weighted output per req well below the team's",
      'Several weeks in a row of low weighted hires per open req',
      'Many open reqs with little weekly activity',
      'Stalled reqs, and reqs in the older aging buckets',
    ],
    watchOutFor: [
      'New recruiters need time to ramp before you compare them',
      'Harder reqs take longer; weighted hires allow for that, plain hires do not',
      'A recruiter who took over reqs from someone else inherits their age',
    ],
  };
}

export const PRODUCTIVITY_HELP: HelpContent = {
  whatYouSee:
    'What each recruiter and sourcer did in the date range: people put into outreach, applications sourced, screens, HM screens and full loops held, offers extended and hires. Tiles show the team; the table ranks people, each with the open reqs they own today beside their work. Follow-ups list what is owed today.',
  howItWorks:
    `Screens count for whoever sat them (every recorded interviewer, else the organizer). HM screens, full loops (onsites and finals), offers and hires count for the application’s credited recruiter, and also for the sourcer credited with the application: a sourced candidate counts for both their sourcer and their recruiter, and the team total counts each once. An interview counts when held: Greenhouse marked it complete, or a scorecard was filed. It counts once, in the week of its first sitting, even when it was split over several sittings or days. A booked interview counts only once it has happened. Outreach comes from Juicebox, counted over complete, synced weeks only. Weighted mode multiplies each count by its role’s complexity score; outreach has no role, so it stays raw. Week to week shows the last ${RECENT_WEEKS} weeks whatever the range. Outreach and screen quality reads the last ${QUALITY_WEEKS} weeks whatever the range, since both rates need weeks old enough to judge: positive response rate is the share of people put into outreach who replied with interest, by contact week, and screen pass-through is the share of held screens that reached the HM screen or later, by screen week. The pill on a tile compares this week with last week up to the same day and time. Goals are weekly per person, summed for the team and prorated in a part week. Goals are set per person by an admin; the team goal is their sum.`,
  whatToLookFor: [
    'People with open roles and little held activity: the table opens on Week to week, ranked by the screens over the weeks shown, with Open reqs (and a bar for the load) beside the name; By person ranks by hires, so sort it by Open reqs, Screens or Full loops to see the load and the work before it.',
    'Gaps in the weeks: a deeper shade means more that week; this week stays plain until it is over. Click a person’s Open reqs to see their work on each of their reqs, least worked first.',
    'Screen pass-through well below the team’s: screens that rarely reach the hiring manager.',
    'Scorecards owed and candidates untouched for 14 days or more: each list names who to chase.',
  ],
  watchOutFor: [
    'A stage with no interview records reads “—”, not 0: the data cannot say.',
    'Unattributed holds work credited to a referrer, a hiring manager, a departed recruiter, or to no one.',
    'Juicebox sends weekly totals, not message threads, so contacts to a reply, days to a two-way conversation and outreach-to-screen conversion cannot be measured.',
    'PlatoVue records an offer only once it has a sent date in Greenhouse, so “debrief” and “pending review” are not shown.',
  ],
};

/**
 * The Hiring managers panels' own sentences: the "?" beside each panel title
 * shows them, and the page's help below is built from the same strings.
 */
export const HIRING_MANAGERS_PANEL_HELP = {
  leaderboardPick: 'Pick rows in the leaderboard to set the Hiring managers filter: the tiles, Req scorecard and Pending actions show only their numbers, every other page follows the filter until you clear it, and the leaderboard keeps listing every hiring manager with the picked ones marked.',
  leaderboardRows: 'Each number in the leaderboard opens its rows.',
  speed: 'Speed shows the median feedback wait (interview to scorecard), the median time in HM review, and every manager\'s median feedback wait averaged.',
} as const;

export const HIRING_MANAGERS_PAGE_HELP: HelpContent = {
  whatYouSee:
    `Who is waiting on each hiring manager, and for how long. Three views. Overview: four tiles (hiring managers, open requisitions, pending actions, and active candidates, those in an active stage), speed against the other managers, and a leaderboard. ${HIRING_MANAGERS_PANEL_HELP.leaderboardPick} ${HIRING_MANAGERS_PANEL_HELP.leaderboardRows} On a phone, one picker at the top of the page switches between Overview, Req scorecard, Pending actions and HM friction, and a bar at the bottom says whose numbers are shown, with Clear. Req scorecard: each open requisition with its hiring manager, in two views. Role health shows which roles need attention: no movement is the days since a candidate last changed stage, and estimated fill is a rough planning date, not a commitment. Decision stages shows where active candidates are waiting now, not completed interviews, offers made or hires; each candidate is in one stage, and a count opens who is waiting. Pending actions: every candidate waiting on a hiring manager, what needs to happen and how overdue it is. A tile filters the queue to that kind of action (select it again for all); a row opens its evidence and the next step. Complete the action in your applicant tracking system.`,

  howItWorks:
    `A candidate is waiting on a hiring manager in one of three ways. Feedback is due ${days(DEFAULT_HM_RULES.feedbackDueDays)} after an interview. A resume review is due after ${days(DEFAULT_HM_RULES.hmReviewDueDays)} in HM review. A decision is due after ${days(DEFAULT_HM_RULES.decisionDueDays)} at the final step. Past that, the action is overdue. ${HIRING_MANAGERS_PANEL_HELP.speed}`,

  whatToLookFor: [
    'Hiring managers with many pending actions, on the leaderboard and in Pending actions',
    'Requisitions on the Req scorecard with several candidates waiting',
    'A feedback wait or review time well above the average across hiring managers',
  ],

  watchOutFor: [
    'Some hiring managers have a coordinator give feedback for them, so their own count can look high',
    'A hiring manager with many candidates will have more waiting at any time',
    'A wait needs a dated interview or stage in the ATS; without one it is not counted',
  ],
};
