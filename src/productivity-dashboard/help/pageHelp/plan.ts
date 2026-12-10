// Help for the Plan pages: Capacity, Forecasting, Hiring
// blueprint, Scenarios and On-Track Plan.

import type { HelpContent } from '../../components/common/HelpDrawer';
import type { SubViewHelpContent } from '../../components/v2/SubViewHeader';
import { REBALANCER_CONSTANTS } from '../../types/rebalancerTypes';
import { CAPACITY_HOURS_MODEL_HOW_IT_WORKS } from './shared';

const HANDOVER_DAYS = REBALANCER_CONSTANTS.TRANSFER_COST_DAYS;

// Panel help: the page help's own sentences about one panel, also shown
// behind that panel's "?" (SectionHeaderV2 `help`). The page help reads them
// from here, so the drawer, the Help article and the "?" carry one wording.

/** Capacity panels (CAPACITY_PAGE_HELP.howItWorks). */
export const CAPACITY_PANEL_HELP = {
  rebalanceSuggestions: `Suggested moves only rank which reqs to move between recruiters the hours model already classified. A move is ranked by the delay it removes, less about ${HANDOVER_DAYS} days of hand-over time.`,
} as const;

export const CAPACITY_PAGE_HELP: HelpContent = {
  whatYouSee:
    'How many hours a week your open reqs need, against the hours your recruiters have. Three parts: Team workload (the team\'s hours, utilization and the recruiters who are the bottleneck), Rebalance suggestions (reqs to move from a busy recruiter to one with room; accept, reject or defer each), and Recruiter workload (one row per recruiter). When the team as a whole has no spare hours, moving reqs cannot help (a move only shifts work from one recruiter to another), so the page lists the options that can: hire, reduce demand or outsource.',

  howItWorks:
    `${CAPACITY_HOURS_MODEL_HOW_IT_WORKS} ${CAPACITY_PANEL_HELP.rebalanceSuggestions}`,

  whatToLookFor: [
    'Recruiters over 100% (Overloaded) or over 120% (Critical) in the Recruiter workload table',
    'Recruiters under 80% (Available or Has room) who have room for another req',
    'Rebalance suggestions with a large delay reduction, and whether the recruiter taking the req has real room',
    'Reqs with no recruiter assigned: they are left out of the hours, and the page says how many. Select the number to see them',
  ],

  watchOutFor: [
    'Complexity factors missing from the data use defaults, which lowers confidence',
    'The hours are an estimate from the model, not time tracked',
    'Every recruiter gets the same weekly capacity, so part-time work and other duties are not allowed for',
    'New recruiters need time to ramp before they carry a full load',
    `Each move costs about ${HANDOVER_DAYS} days of hand-over`,
    'Accepting a move adds up to two items to the action queue (reassign the req, tell the hiring manager); nothing changes in your ATS',
  ],
};

/** Forecasting panels (FORECASTING_PAGE_HELP.whatYouSee). */
export const FORECASTING_PANEL_HELP = {
  expectedFills: 'Expected fills by month places each open req in the month of its 50% forecast date, once even when it has several openings (the forecast is its first hire); pick a month to see its reqs. A req with no simulated forecast (no candidate past review, or no hire in any run) is not placed, and the line under the months says how many.',
  openRequisitions: 'Each row shows its status with the target and where the target comes from, the forecast fill date with its range, a pre-mortem risk and the most likely failure mode. Open a row for the req drawer.',
} as const;

export const FORECASTING_PAGE_HELP: HelpContent = {
  whatYouSee:
    `Every open requisition, checked against its target. The answer card says how many reqs with a target are at risk of missing it, and the most common cause. ${FORECASTING_PANEL_HELP.expectedFills} The four tiles count the open reqs and how many are On track, At risk and have no target date; pick a tile to filter the list below. ${FORECASTING_PANEL_HELP.openRequisitions} "Plan a new role" opens the Hiring blueprint for a role with no candidates yet.`,

  howItWorks:
    'One rule for "on track" across Plan: a req is On track when its 75% forecast date (the On-track plan\'s ETA) is on or before its target, and At risk when it lands after, or when the req has already used its whole 75% time to fill. The target is your team\'s target if one is set, else the target from Greenhouse, else the time-to-fill goal (opened date plus your target time to fill), the same target Open Req Status shows. A req with none has no verdict. The Forecast column simulates every open req 1,000 times from its candidates past review: the date is the 50% point, with the 10% to 90% range beneath. A req with no candidate past review shows the benchmark range for similar roles instead, labelled as such. Every date counts from the date your data was loaded, not from the clock. The answer says how often the 75% date has held on your own closed reqs. The 0–100 health score (pace, pipeline depth, recent activity) is now a driver in the req drawer, not the verdict. Risk is a separate 0–100 pre-mortem risk score; higher is riskier, and its Failure mode names how the req is most likely to slip: an empty or stalled pipeline, a slow hiring manager (HM bottleneck), an offer at risk, a complexity mismatch or age decay, with the main issue beneath it.',

  whatToLookFor: [
    'At risk reqs with the most days late: they lead the table',
    'At risk with an empty or stalled pipeline: sourcing is the fix',
    'HM bottleneck as the failure mode: the hiring manager, not the pipeline, sets the date',
    'Months in Expected fills by month that are thin against what you need to hire',
    'Reqs with no target date: set one in Open Req Status to get a verdict',
  ],

  watchOutFor: [
    'The forecast counts a req once, at its first hire; a req with several openings fills them one by one',
    'Benchmarks come from your own history; a cohort with few closed reqs leans on the global average',
    'A time-to-fill goal is a goal, not a promise made to a hiring manager; set a team target where one was agreed',
    'Budget or strategy changes can move a date that the data cannot see',
  ],
};

/** Scenarios panels (SCENARIOS_PAGE_HELP.howItWorks): what each of the three scenarios models and what you set. */
export const SCENARIOS_PANEL_HELP = {
  chooseScenario: 'Spin up a team models hiring a new team by a target date: you set the team size, the target days, the function, level and location, and optionally a hiring manager (slow feedback from them shows as a bottleneck; it does not change the predicted time to fill) and the recruiters to assign (left empty, the new work is spread evenly across every recruiter). Hiring freeze models pausing hiring for a set number of weeks: you set the weeks, what happens to candidates, and which reqs it covers. Recruiter departs plans how the work moves when a recruiter leaves: you set who leaves, when, and how their reqs are reassigned.',
} as const;

export const SCENARIOS_PAGE_HELP: HelpContent = {
  whatYouSee:
    'A way to test a staffing or pipeline change before you make it. Pick one of three scenarios, set its inputs and run it. You get back a verdict, the change against today, an action plan and how sure the answer is. Each action plan step has a priority, an owner and a due date, ready for the action queue, and every number in the result has a citation.',

  howItWorks:
    `Choose one of three scenarios and set its inputs. ${SCENARIOS_PANEL_HELP.chooseScenario} The simulator applies the inputs to your current reqs, pipeline and team, then shows a verdict, what changes against today, an action plan and how sure it is.`,

  whatToLookFor: [
    'The verdict: on track, at risk or unlikely',
    'The change against today in expected hires, offers, pipeline gap and time to offer',
    'Action plan steps marked with the highest priority, and who owns them',
    'A low confidence, and the small samples behind it',
  ],

  watchOutFor: [
    'A scenario is a model of your current data, not a promise',
    'It cannot see budget or market changes that are not in the data',
    'Run more than one scenario before you decide',
  ],
};

export const ON_TRACK_PAGE_HELP: HelpContent = {
  whatYouSee:
    'A plan for one open req: when the hire is likely to start, what sets that date, and what each stage needs from here. Pick a req from the list, or search for one; the list shows the reqs needing attention first. A target marked est. is a benchmark (the opened date plus the target time to fill), not a committed start date. With no target set, slide along the target track to try a date.',

  howItWorks:
    'We compare the req\'s pipeline today with how similar roles have moved through each stage. From the target start date we work backward, stage by stage, to the candidates and interviews each step needs and when. With no target date, we project forward from today at the same pace.',

  whatToLookFor: [
    'Whether the plan can meet the target start date',
    'The stage that sets the pace (the bottleneck)',
    'Stages where the pipeline is short of what one hire needs',
    'Actions that move the date, and who owns them',
  ],

  watchOutFor: [
    'Projections come from similar past roles, not a promise',
    'A req with no target start date has nothing to grade: it shows a projection only',
    'Small cohorts give wide ranges',
    'Moving the target date on the slider is a what-if; it does not change the req',
  ],
};

/** The Hiring blueprint, which is the Forecasting tab in its standalone planner mode. */
export const HIRING_BLUEPRINT_PAGE_HELP: SubViewHelpContent = {
  description: 'Plan a role that does not exist yet from your own history: when it lands, how many candidates each step needs and by when, and where the hires come from. Type a job title and pick one of your past titles, or press Enter to use your own wording: the role fills from the closest past roles, and you can change any field. Or choose a function, or start from a role you hire for often: each shows its typical days to fill, where half of past hires beat the first number and three in four the second. Add a start date to see the odds of making it and the latest day to kick off.',
  howItWorks: 'The role is matched to past hires on function and level first, widening to function, job family, location type, level and then every role until at least 5 hires were measured; the page says which match it used. Days to fill run from the opening each hire filled to the hire date (from the application, when the opening was created after the hire applied), and P25, P50 and P75 are the same numbers Scenarios and On-track use. The odds of a start date are the share of past hires like this that filled that fast. Plan at picks the date that share of past hires beat (50%, 75% or 90%), and it moves every date and pace on the page. When shows your plan on top, counted back from your start date (or from the plan date when the start date is out of reach), and below it, on the same dates, the past hires it comes from. Step dates come from the gaps between steps on past hires\' own paths. How many works back from the hires you want, one measured pass rate per step, and applications are counted from the share of applicants who reached a screen. From where shows where past hires came from, each channel\'s hires per 100 candidates and the candidates each channel would need to supply. With Juicebox connected, outreach is sized from the sourced candidates your team added per person contacted in the same weeks. Team hours are the booked length of past interviews for roles like this times the people in the room. Who could take it lists recruiters with room for more screens (from Capacity) and the people who sat these interviews before. The market shows who does this work where the role sits, from public data; concentration is the occupation\'s share of local jobs against its US share. A hiring manager chosen under More shows their own record. The market and the hiring manager\'s record are shown beside the plan, not folded into it. The reqs this is based on are every role in the cohort with a measured hire; open one for its hires. The accuracy line replays the same rule on past reqs as of the day each opened; a req still open past its P75 counts as a miss. Save a blueprint for everyone in your organization, open a saved one to recompute it on today\'s data, compare two, link one to the req it became (once the role is open in your ATS) to see plan vs actual, or send a read-only link to a hiring manager who has no PlatoVue login. Plan pace to date is the blueprint\'s weekly pace times the weeks since the req opened; a candidate counts toward a step once they reached it or any later one.',
  whatToLookFor: ['The share of past hires that filled by your start date, and the latest kickoff that still makes it', 'How much of the time goes before the eventual hire is first screened', 'The weekly pace each step needs', 'Rates or step lengths borrowed from a wider cohort', 'Interview hours a week against who has room', 'How often the P75 held on past reqs'],
  watchOutFor: ['A plan built on few hires; the trust line gives the count', 'What-if edits change the plan, never your data, and are labelled wherever they show', 'Team hours count booked interview time only; prep and scheduling are not counted', 'Nothing is created or changed in your ATS', 'A shared link is a snapshot with no candidate or person names; send a fresh one when the plan changes'],
};
