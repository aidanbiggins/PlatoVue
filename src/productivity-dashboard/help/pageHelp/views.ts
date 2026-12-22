// Help for the Leader view, Funnel report and Open req status pages.

import type { SubViewHelpContent } from '../../components/v2/SubViewHeader';
import type { HelpContent } from '../../components/common/HelpDrawer';
import { CLOSE_TO_OFFER_HELP, ENTITY_PANEL_HELP, NEEDS_A_MOVE_HELP } from './entities';
import type { PanelHelp } from '../panelHelp';
import { MIN_SAMPLE } from '../../services/expectedHiresService';
import { openReqThresholds } from '../../services/openReqThresholds';

/** The stage-wait ratio a workspace gets when it sets none (Settings' open req thresholds). */
const DEFAULT_STAGE_AGE_RATIO = openReqThresholds(undefined).stageAgeRatio;

/**
 * Leader View's panels: how each one counts, behind the panel's "?"
 * (LeaderViewReport). The page help below carries the same sentences, so the
 * panel, the help drawer and the Help article say it once.
 */
export const LEADER_PANEL_HELP = {
  pipelineStands: 'Where the pipeline stands counts the active applications on the open roles by stage and by time in the current stage, from the recorded move into it; each bar is its own stage.',
  everyOpenRole: 'Possible feeder relationships need human confirmation; each requisition keeps its own risk and aging signals',
  orgTiles: 'Where the open roles sit in the org shows each direct report\'s whole branch as a tile sized by open roles; select a tile to step down a level.',
  pipelineByDepartment: 'Pipeline by department splits each department\'s active applications by stage group.',
  momentum: 'Hiring momentum is hires and offers out per week on the roles in scope.',
  teams: 'Teams and who covers them lists open roles by department with the recruiters working them.',
  // leaderViewService recruiterMap: counted roles (not Paused) whose recruiter makeActionableRecruiterFilter keeps; LeaderViewReport showTeams.
  recruiters: 'Recruiters lists each recruiter who owns an open role in scope, most open roles first, with the departments those roles sit in. Roles on hold are not counted, and a role whose recruiter has left or is a placeholder counts for no one. With fewer than two departments, the table also shows each recruiter\'s openings to fill, roles that need attention and active applications.',
} as const;

/**
 * The Interview calendar's list view (InterviewCalendarV2): the "?" on its
 * Interviews panel, and the same words in the page's help (calendarHelp).
 */
export const INTERVIEW_CALENDAR_PANEL_HELP = {
  interviews: 'The list has one row per interview in the week shown, on the roles in your filters, after the stage, interviewer and search filters. The count beside the title leaves out steps an admin answered Not an interview in Settings › Interview steps (a lunch, a meet and greet, a walk-out); they stay in the list, marked as owing no scorecard.',
} as const;

/**
 * The signed-in page's what-to-do panels (components/v2/entity), whose "?"
 * carry ENTITY_PANEL_HELP: the page help says the same, with the roles they
 * read. A shared link has no such panels, so its help leaves this out.
 */
/** The signed-in page's offer lines under a role's status (LeaderRoleOffers); a shared link carries no names, so its help leaves this out. */
const LEADER_OFFER_LINES_HELP = 'Under a role\'s status, each offer out names the candidate, when it went out and when it lapses (amber at three days or fewer, red once lapsed), and each application at Offer with nothing sent that Needs a move does not already list says since when. A line opens its rows; the name opens the candidate\'s page.';

const LEADER_WHAT_TO_DO_HELP = `Needs a move and Close to offer, at the top, cover the candidates in play today on the open roles this page lists. ${ENTITY_PANEL_HELP.needsAMove} ${ENTITY_PANEL_HELP.closeToOffer}`;

export const LEADER_VIEW_HELP: SubViewHelpContent = {
  description: 'One page for a leader: the roles posted for their teams with a status each, the pipeline and time to fill behind those roles, and which recruiters cover each department.',
  howItWorks: 'Pick the leader in the Hiring manager filter and their whole reporting chain from the published org structure comes with them; with no leader chosen the page follows the master filters. Roles and their status come from the Open req status inventory. A role reads Offer out while an offer on it has a sent date in Greenhouse and no answer; with someone at the Offer stage and nothing sent, At Offer, nothing sent; with only a declined offer at the Offer stage, Offer declined. Open roles are the roles the ATS marks Open, the same count as Open req status; roles on hold are named beside the count ("2 on hold, not counted") and listed in the table as Paused. Hires and pending offers are counted over the last 90 days; pending starts are hires whose start date is still ahead, on any role in scope, and a role whose only remaining candidate has accepted and not started reads Offer accepted, awaiting start; time to fill is the median over roles filled in the last 12 months, measured from the opening the hire filled. Departments are the ATS department on each requisition. '
    + `${LEADER_PANEL_HELP.pipelineStands} ${LEADER_PANEL_HELP.orgTiles} ${LEADER_PANEL_HELP.pipelineByDepartment} ${LEADER_PANEL_HELP.momentum} ${LEADER_PANEL_HELP.teams} ${LEADER_PANEL_HELP.recruiters} `
    + `${LEADER_OFFER_LINES_HELP} ${LEADER_WHAT_TO_DO_HELP} `
    + 'Posted: R lights when the ATS has a live external post for the role (the careers page), and is grey when there is none — that one is a fact from Greenhouse. L and i are not: our Harvest connection carries no board syndication field, so those light only as proof of the positive — an applicant arrived from LinkedIn or Indeed in the last 30 days — and are dashed otherwise, meaning unknown rather than unposted. To see whether a role is actually on a board, open its job post in Greenhouse. Similar roles may be suggested as possible feeders only when posting, location, level and hiring-manager evidence agrees. These suggestions never exclude a role from attention counts or aging. On a phone, Sort by, Group by and the Posted key are in the View button over Every open role, and the open-roles files and Send a link are in the ⋯ menu.',
  whatToLookFor: [
    'Roles that need attention: open, with candidates waiting in a stage longer than this workspace\'s own history, or no recorded stage movement past the workspace threshold',
    'Open roles with unknown posting status: verify their job posts in Greenhouse',
    'Departments with open roles and no recruiter assigned',
    'A median time to fill or days open that is out of line with the rest of the organization',
  ],
  watchOutFor: [
    'A leader with unmatched people in the org structure: their teams\' roles cannot be attributed and are left out, and the page says how many',
    'Openings to fill is only shown where the ATS settles the count',
    'A dashed R means the posting sync has not assessed the role yet, not that it is unposted',
    'A dashed L or i means unknown, never unposted: Greenhouse does not tell us which boards a post was sent to',
    LEADER_PANEL_HELP.everyOpenRole,
    'A shared link is a snapshot with no candidate names or ids; it does not update',
  ],
};

/**
 * Leader View's help on a shared link (SharedReportPage), which has no filters,
 * no ⋯ menu and may refresh: the in-app sentences and the snapshot warning are
 * left out, the method is the same.
 */
const LEADER_IN_APP = LEADER_VIEW_HELP as { description: string; howItWorks: string; whatToLookFor: string[]; watchOutFor: string[] };
export const LEADER_VIEW_SHARED_HELP: HelpContent = {
  whatYouSee: LEADER_IN_APP.description,
  howItWorks: LEADER_IN_APP.howItWorks.replace(/^Pick the leader[^.]*\. /, '').replace(`${LEADER_OFFER_LINES_HELP} ${LEADER_WHAT_TO_DO_HELP} `, '').replace(/ On a phone, Sort by[^.]*\.$/, ''),
  whatToLookFor: LEADER_IN_APP.whatToLookFor,
  watchOutFor: LEADER_IN_APP.watchOutFor.filter(line => !line.startsWith('A shared link')),
};

export const PIPELINE_REVIEW_HELP: SubViewHelpContent = {
  description: 'Pull a hiring funnel report on demand: a few groups of the org chart side by side, how many people reached each stage each week, and where every open role stands.',
  howItWorks: 'Each group is one or more leaders in the published org structure; its roles are every requisition owned by a hiring manager in their reporting chains, optionally only those whose title contains a word you give. Counts are the Overview\'s weekly funnel activity over those roles: recruiter screens, HM screens and onsites held (Greenhouse marked the interview complete, or a scorecard was filed for it; each interview once, in the week of its first sitting, even when split over several days), offers by the day extended, hires by hire date. The open roles below are Open Req Status for the same roles. Master filters do not apply, so a report covers the same roles every time; the one exception is the source filter, which narrows the candidates counted to the channels it names. On a phone, build or change the report with Edit report at the top of the page; Save as PDF and Download Excel are in the ⋯ menu.',
  whatToLookFor: [
    'Weeks where recruiter screens or HM screens drop: the bottom of the funnel follows a few weeks later',
    'A group whose hires per week stay flat while screens rise: look at the stage between them',
    'Open roles that need attention or have a thin pipeline',
  ],
  watchOutFor: [
    'Roles whose hiring manager is not matched to a person in the org structure are left out',
    'The current week is partial; the averages use full weeks only',
    'A shared link is a snapshot with no candidate names; send a fresh one when the numbers should move',
  ],
};

/**
 * The page's one help source. The pass-through rule here (a skipped stage
 * counts as progress) is the live one from openReqPipelineEvidence; the old
 * "How to read this view" drawer stated the opposite and is gone. The scope
 * numbers it carried are added inside the component as a "This scope" block.
 */
export const OPEN_REQ_STATUS_HELP = {
  whatYouSee: 'Every open requisition in scope, compared on the same pipeline stages: openings to fill, pending starts, applications at each stage, the latest activity and a next step. The totals above the table count open roles, openings to fill and roles that need attention.',
  howItWorks: 'Review includes leads and applications. Recruiter screen, hiring-manager screen, interview, final interview and offer are separate columns; Other retains current stages outside those groups. Current shows active / ever-observed applications, not unique people. The line under each box is the next-stage pass-through rate: reaching the next stage or any later one (a skipped stage counts as progress). An application that was rejected, withdrew or was transferred with that stage as its furthest counts as not moving on, even when no exit date was recorded. A line with no rate has no resolved outcomes and not enough history for an estimate yet; expected rates are labeled Exp. Select a count to inspect current or historical applications. Accepted offers are excluded from active counts and listed under Openings. A box is the volume health of its own stage: green when the people in it alone are at least 80% likely to fill the remaining openings at historical rates, orange at 50–79%, red below 50%; once a later stage alone looks like enough, the stages before it show a check (covered, if rates hold). An empty box is grey, except the first gap: the first empty stage with fewer than 1 person expected from the stage before (red). Grey when rates are unknown, or the role is paused or has nothing to fill. Stale chips count individual applications. Role coverage, the badge under each row, applies to the whole role: green is at least 80% modeled coverage and enough expected acceptances, yellow at least 50% coverage but below green, red below 50%, grey incomplete evidence, unknown openings or a paused role. Row activity is the latest qualifying event, not necessarily stage movement. Target-start dates and detailed evidence are available inside each role. Master dimension filters apply; the reporting-period start and candidate-source selections do not limit this current inventory. Hover or tab to a hiring manager\'s name to see who they report to, up to the top of the published org structure, with the date that chart was exported; it shows with a mouse or keyboard, not on a touch screen.',
  whatToLookFor: [
    'Next steps marked with an amber dot: they come from supported movement or stage-aging signals',
    'Red role coverage, which suggests more pipeline is needed',
    'Stale counts, a separate waiting-time signal',
    'Roles whose openings are unknown; unknown is not zero',
  ],
  watchOutFor: [
    'One requisition may have several openings. To fill counts unassigned open openings; assigned and closed openings are excluded',
    'Current / ever-observed is not a conversion rate',
    'Missing history can prevent a delay check. No flagged delay does not mean on track',
    'Other next steps help you inspect the available evidence; they are not a diagnosis or an assigned task',
    'Needs attention remains the supported movement/stage-aging filter, not a forecast-risk filter',
    'Health colours are conditional planning signals, not calibrated confidence or a promise to hit the target date',
    'Paused (on-hold) roles and review queues are not counted in the totals',
    'A role marked "Looks finished" is still Open in the ATS (every opening hired, or no activity for a long time): it stays in the count; close it in Greenhouse',
    'Posting destinations, actual starts and delivery confidence are not verified by this view',
  ],
};

/**
 * The role page's health badge: reqHealthService's rules, in the settings the
 * page assessed with (reqHealthSettingsFor at the configured stalled
 * threshold, as Overview and the role's peer comparison read it). Said in the
 * drawer the badge opens.
 */
export function roleHealthHelp(s: { stalledThresholdDays: number; zombieThresholdDays: number; atRiskDaysOpen: number; atRiskMinCandidates: number }): Record<'STALLED' | 'ZOMBIE' | 'AT_RISK', string> {
  return {
    STALLED: `Stalled: no candidate activity for ${s.stalledThresholdDays}–${s.zombieThresholdDays - 1} days.`,
    ZOMBIE: `Zombie: no candidate activity for ${s.zombieThresholdDays} days or more.`,
    AT_RISK: `At risk: open ${s.atRiskDaysOpen} days or more with fewer than ${s.atRiskMinCandidates} candidates ever on the role.`,
  };
}

/**
 * The role page's panels, in the one short help format (help/panelHelp.ts):
 * the panel's "?", the page help drawer's "Panel by panel" and the Help
 * article all read these. Every sentence restates a rule the panel's code or
 * the old help applied; none is new.
 */
export const ROLE_PANEL_HELP = {
  /** The header's On-track plan fact. */
  onTrack: {
    lead: 'Whether the plan expects to fill this role by its target start.',
    points: [
      'The target start is the one Open req status shows.',
      'On track: the plan\'s 75% hire date is on or before the target start.',
      'At risk: that date is later, or the role is open longer than its 75% time to fill.',
    ],
  },
  /**
   * Waiting in stage (OpenReqStageAgingChart), at the finding's investigation
   * ratio. With no ratio (the help drawer's panel list, the Help article) it
   * names the default and says a workspace can set its own.
   */
  waitingInStage: (ratio?: number): PanelHelp => ({
    lead: ratio === undefined
      ? `Stages where this role's median wait is past ${DEFAULT_STAGE_AGE_RATIO}× the usual time, or your workspace's own setting.`
      : `Stages where this role's median wait is past ${ratio}× the usual time.`,
    points: [
      ratio === undefined ? 'Amber: waiting past that multiple of the usual time. Grey: within it.' : `Amber: waiting past ${ratio}× the usual time. Grey: within it.`,
      'Usual: the median finished wait in this stage, from 30 or more past waits. The drawer names the roles it comes from.',
      'On the right: how many wait too long, and the median wait of everyone in the stage.',
      'Click a stage to see who is waiting, longest first.',
    ],
    details: [
      'Waits still running and finished waits are different groups, so this is not a forecast.',
      'A long wait is a reason to talk with the hiring team, not proof of fault. No owner is assumed.',
    ],
  }),
  /** Pipeline at a glance (PipelineCells on the role detail). */
  pipelineGlance: {
    lead: 'Where this role\'s active candidates are now, stage by stage. Click a box to see them.',
    points: [
      'Box: in the stage now, over everyone who ever reached it.',
      'Colour: could this stage alone fill the role? Green 80% or more likely, orange 50–79%, red under 50%.',
      'Line under a box: the share that moved on, coloured against your target. "other roles" means the rate comes from other roles.',
      '≈ next: how many of the people here should reach the next stage. Gap: the first empty stage with under 1 on the way.',
      'Role coverage, the badge: whether the whole pipeline can fill the role.',
    ],
    details: [
      'Active applications only; accepted offers are left out.',
      'A skipped stage counts as moving on. Rejected, withdrew or transferred with this stage as the furthest counts as not moving on.',
      'A check means a later stage alone looks like enough if rates hold. Keep sourcing until an offer is accepted. Grey means rates unknown, the role is paused, or nothing to fill.',
      'Stale: applications waiting longer than usual in the stage.',
      'Role coverage is green at 80% or more likely coverage with enough expected acceptances, yellow at 50% or more, red under 50%, grey when evidence is incomplete.',
    ],
  },
  /** The Pipeline section (OpenReqPipelineTab): the stage boxes as a picker, the cohort switch, the stage's figures and its applications. */
  pipelineStages: {
    lead: 'Pick a stage box, or All stages, to list applications. The switch: now, stale, added in 7 days, or ever.',
    points: [
      'Current: in the stage now. Ever reached: everyone recorded in it, including people who moved on or left.',
      'Stale: waiting past the usual time times your stale setting; a booked future interview is excluded. A dash means entry dates are not verified.',
      'Added in 7 days: first seen in the stage, or back in it, in the last 7 days. Repeat interviews add nothing.',
      'Upcoming interview: a future interview recorded in this or a later stage. It does not prove an interview happened or that someone is ready.',
      'Each box: rate to the next stage, coloured against your target, and ≈ expected. The line below: how many moved on, and other roles\' rate.',
    ],
    details: [
      'Someone put in Offer and moved back with no offer sent does not count as reaching Offer.',
      'All stages lists every application on the role once, with its stage; one that reached several stages counts once under Ever reached.',
      'Active applications only; accepted offers are left out. Missing history is not rebuilt, so with gaps a first sighting can come after the real entry.',
      'The rate counts only people who left the stage: still waiting is not a failure, and a skipped stage counts as moving on. It covers the next stage, not any later one.',
      'Other roles\' rate needs at least 30 finished applications and leaves this role out. The colour compares the rate with your target; it is not statistical significance.',
      '≈ expected: how many of the people in the stage now should reach the next one, from each person\'s own history where source and feedback match. Fractions are averages, not people. Future sourcing and people already further along are left out.',
      'Days in stage counts calendar days from the verified entry. ≥ means first seen that many days ago with the entry unverified. Usual: the median finished wait in that stage, from 30 or more past waits.',
      'Recorded-stage timing uses the ATS\'s own stage names, which the integration may already group. Greenhouse\'s first-seen history is left out of usual times because it misses repeat visits. Full interview plans are not checked. A historical median there is descriptive, not a delivery probability.',
    ],
  },
  /** Pipeline strength, the ≈ figure in the Pipeline section's header (openReqProjection). */
  pipelineStrength: {
    lead: 'About how many of today\'s active applications should end in an accepted offer, from past roles like this one.',
    points: [
      'Each estimate uses at least 30 finished applications from other roles, starting with the same function, job family, level and location.',
      'Matching source channels and feedback are used only with 30 finished examples each; otherwise broader history is used.',
      'Click the figure for arrivals by stage, how many applications were modeled and the chance of filling the remaining openings.',
      'A planning estimate, not an on-time promise. The same drawer shows how past estimates turned out, checked weekly once 30 past roles have an outcome.',
    ],
    details: [
      'More evidence needed: not every active application has enough matching history, so no total is given.',
      'Cohorts fall back from function, job family, level and job location through broader role and function history to the whole company. This role is left out of its own history.',
      'Source categories follow Source mix. Sourced, referral and applicant channels get no preset quality ranking.',
      'Positive, negative and mixed recommendation patterns are learned from feedback recorded before each past stage exit; missing feedback falls back to stage history. No interview text or candidate names are downloaded.',
      'Rates include modest smoothing. The fill chance shares rate uncertainty within matched groups; different groups are assumed independent.',
      'Completed-only history, missing events, correlated candidates and process changes can bias the result. Future sourcing, withdrawals after acceptance and actual start dates are not modeled. Accepted offers are left out.',
    ],
  },
  /** Data checks, at the foot of the Pipeline section: the role's non-operational signals. */
  dataChecks: {
    lead: 'Gaps in this role\'s data that limit what the pipeline can show. They are not problems with the hiring.',
    points: [
      'Each row names a check and, where it applies, how many applications it covers. Open it for what was found and the fix.',
      'A check shows only when it fires.',
    ],
    details: [
      'Checks cover the opening count, hiring-manager assignment, stage-movement coverage, unknown stage ages and unmapped stages.',
      'Unmapped stages are fixed in Settings › Stage mapping; an administrator gets the link under the check.',
    ],
  },
  /** Weekly pipeline activity (OpenReqActivityChart) and its daily calendar. */
  activity: {
    lead: 'How many applications reached each stage, each week. Arrivals, not who is there now.',
    points: [
      'Each application counts once per stage, in the week it first got there in the loaded history.',
      'Accepted: offer accepted, not a start. Declined: the candidate said no to an offer. Withdrew: the candidate left before an offer.',
      'Dashed trend lines use full weeks only. They are not a forecast.',
      'Daily activity: the same arrivals by local calendar day. Darker is busier; dashed squares are before the role opened.',
    ],
    details: [
      'A company rejection counts in neither Declined nor Withdrew.',
      'Repeat visits to a stage add nothing. Missing dates are left out, never guessed.',
      'The four shades are quarters of the busiest day in the window. Days before the role opened are unknown, not zero.',
      'Click a week or a day, or pick one in Explore a week, to see the people.',
    ],
  },
  /** Where the pipeline came from (RoleSourcesPanel). */
  sources: {
    lead: 'Which channels brought applications to this role, and how far each got.',
    points: [
      'Bar: share of the channel\'s applications that reached the step or later. Compare bars down a column.',
      'Tick: the same channel on similar roles, of the same function and level.',
      'From the HM screen on, a green bar is above its tick and an amber bar below it.',
      'A green row is the channel the hire came from.',
      'Click any number to see the applications.',
    ],
    details: [
      'Similar roles: the same function and level, or the same function when the role has no level.',
      'A step is dated by the first recorded move into it; a blank date means it was passed over or not dated.',
      `A bar takes a colour only when the channel has ${MIN_SAMPLE} or more applications here and on similar roles. The screen stays neutral: more screens is not plainly better, as on Compared with similar roles.`,
    ],
  },
  /** Compared with similar roles (RolePeerComparison). */
  peers: {
    lead: 'This role beside roles of the same function and level, open in the past year.',
    points: [
      'Dot: this role. Tick: the peers\' median. Shaded: the middle half of the peers.',
      'Inside the shaded part is typical; outside it is faster, slower, higher or lower than most.',
      'Green is the better side, amber the worse, only where better is clear: the bar\'s ends, the dot and the verdict.',
      'Click a row\'s range to see every peer and open its role page.',
    ],
    details: [
      'Similar roles: the same function and level, or the same function when the role has no level.',
      `With fewer than ${MIN_SAMPLE} peers measured there is no typical range, only the median.`,
      'Better is clear for a shorter time to fill or to first screen, and a higher onsite-to-offer or offer accept rate. Applications per week and screen rate stay neutral: more is not always better.',
      'A role still open with no hire shows its days open so far. That is a floor, so it can read as slower than most, never faster.',
      'A peer without the data is left out, never counted as zero.',
    ],
  },
  /** Role history (RoleHistoryGrid). */
  history: {
    lead: 'How this role moved, week by week. Click any count to see the people.',
    points: [
      'Each column is a week, Monday to Sunday. A dashed outline, and a * after the date, is this week so far.',
      'Records dated before the open date are left out. From first activity starts the table at the first of them; (+n) is how many.',
      'Blank means none that week. A dash means not known.',
      'Held: interviews marked complete or with a scorecard filed, counted once, in the week of the first sitting.',
      'The bar under a Held count has one mark per interview, coloured by how its panel voted. The legend names the colours.',
    ],
    details: [
      'Counted the way the Funnel report counts, for this role only.',
      'Green: every vote yes. Red: every vote no. Amber: mixed. Grey: every vote is no decision, or none is in yet.',
      'Strong yes counts as yes and definitely not as no. No decision next to a yes or a no is mixed, and mixed never reads as yes. No pass bar is applied.',
      'An outlined mark still has scorecards owed; its colour is the votes so far. A grey outline has no yes or no in yet.',
      'A card not filed after the application closed is not owed. Steps set to No scorecard, such as a lunch or a meet and greet, owe no card and get no mark.',
      'A Held count opens each interviewer with their vote.',
    ],
  },
  /** Interviews for this role (RoleInterviewsByCandidate). */
  interviews: {
    lead: 'Every interview on this role, one row per candidate.',
    points: [
      'Beside each interviewer: their vote, owed until they file, overdue once late, not filed if the application closed.',
      'Strong yes counts as yes and definitely not as no. No decision is not a vote.',
      'Open a row for that candidate\'s interviews; click an interview for its details.',
    ],
    details: [
      'Held: Greenhouse marked it complete, or a scorecard was filed.',
      'Steps set to No scorecard, such as a lunch or a meet and greet, owe no card.',
    ],
  },
  /** Openings (the role detail's Openings & postings view): one row per seat. */
  openings: {
    lead: 'Each row is one seat on the role, numbered as in the ATS.',
    points: [
      'Open seats with nobody on them are what is left to fill. Unknown is not zero.',
      'Filled means the ATS tied the seat to an application. Filled by names that candidate.',
      'Planned start comes from the accepted offer. It does not prove the person has started.',
      'Days open runs from the open date to the close date, or to the assessment date while open.',
    ],
    details: [
      'A seat without its own number shows the ATS record id instead.',
      'An accepted offer not tied to any seat is listed under the table.',
    ],
  },
  /** Postings (the role detail's Openings & postings view). */
  postings: {
    lead: 'Where candidates can find this role.',
    points: [
      'Careers page and Internal board come from the ATS job posts: live since the day the post went up.',
      'LinkedIn and Indeed are inferred: applicants whose recorded source names that board, in the last 30 days.',
      'Unknown means the sync has not checked this role\'s posts.',
    ],
    details: [
      'Board counts are applications, not people, and miss applicants whose source was not recorded.',
    ],
  },
} as const satisfies Record<string, PanelHelp | ((ratio: number) => PanelHelp)>;

/** The role page's help drawer: the page in brief, then every panel's own help, in page order. */
export const ROLE_PAGE_HELP: HelpContent & { panels: readonly { title: string; help: PanelHelp }[] } = {
  whatYouSee: 'One role on one page: who needs a move, how the pipeline stands, its activity and interviews, and how it compares with similar roles.',
  howItWorks: 'Needs a move, Close to offer and the role detail read the live pipeline today. Role history covers every week since the role opened, or since its first activity when switched to that. Interviews come from the interview calendar, booked ones included. A role outside your filters still opens and says so. Each panel\'s ? says how it counts, in the same words as below.',
  whatToLookFor: [
    'Candidates waiting past the usual time, and whose move it is',
    'Stages in amber: people waiting much longer than usual',
    'A red gap in Pipeline at a glance: the first stage nobody is coming to',
    'Rows marked slower or lower than most similar roles',
  ],
  watchOutFor: [
    'Missing dates stay missing: a wait shows only when the move into the stage is recorded',
    'Paused roles and review queues have no Needs a move or Close to offer',
    'Lunches and greets show as owed until their step is set to No scorecard in Settings › Interview steps',
  ],
  panels: [
    { title: 'Needs a move', help: NEEDS_A_MOVE_HELP },
    { title: 'Close to offer', help: CLOSE_TO_OFFER_HELP },
    // No ratio here: a workspace can set its own, so the drawer and the article name the default; the panel's own ? uses the finding's ratio.
    { title: 'Waiting in stage', help: ROLE_PANEL_HELP.waitingInStage() },
    { title: 'Pipeline at a glance', help: ROLE_PANEL_HELP.pipelineGlance },
    { title: 'Pipeline by stage', help: ROLE_PANEL_HELP.pipelineStages },
    { title: 'Pipeline strength', help: ROLE_PANEL_HELP.pipelineStrength },
    { title: 'Data checks', help: ROLE_PANEL_HELP.dataChecks },
    { title: 'Weekly pipeline activity', help: ROLE_PANEL_HELP.activity },
    { title: 'Openings', help: ROLE_PANEL_HELP.openings },
    { title: 'Postings', help: ROLE_PANEL_HELP.postings },
    { title: 'Interviews for this role', help: ROLE_PANEL_HELP.interviews },
    { title: 'Role history', help: ROLE_PANEL_HELP.history },
    { title: 'Where the pipeline came from', help: ROLE_PANEL_HELP.sources },
    { title: 'Compared with similar roles', help: ROLE_PANEL_HELP.peers },
    { title: 'On-track plan', help: ROLE_PANEL_HELP.onTrack },
  ],
};
