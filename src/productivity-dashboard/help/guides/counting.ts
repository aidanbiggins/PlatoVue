/**
 * Help articles: how the numbers are counted.
 *
 * Every claim below was checked against the code named in `sources`. Where a
 * threshold is an exported constant, the text reads the constant, so the
 * guide cannot drift from the app.
 */
import type { HelpArticle } from '../types';
import { DEFAULT_HYGIENE_SETTINGS, HYGIENE_SCORE_BANDS } from '../../types/dataHygieneTypes';
import { ABANDONED_STAGE_DAYS } from '../../services/reqHealthService';
import { MIN_LAG_SAMPLE } from '../../services/hiresTrendService';

const ZOMBIE_DAYS = DEFAULT_HYGIENE_SETTINGS.zombieThresholdDays;
const STALLED_DAYS = DEFAULT_HYGIENE_SETTINGS.stalledThresholdDays;
const STAGNANT_DAYS = DEFAULT_HYGIENE_SETTINGS.ghostThresholdDays;
const AT_RISK_DAYS = DEFAULT_HYGIENE_SETTINGS.atRiskDaysOpen;
const AT_RISK_CANDIDATES = DEFAULT_HYGIENE_SETTINGS.atRiskMinCandidates;

export const COUNTING_ARTICLES: HelpArticle[] = [
  {
    id: 'hires-starts-offers',
    title: 'Hires, starts and offers',
    area: 'counting',
    summary: 'What counts as a hire, a start or a pending offer, and how are the Hires chart lines drawn?',
    route: '/command-center',
    keywords: ['hire', 'hired', 'mark as hired', 'offer accepted', 'start date', 'expected hires', 'pending offers', 'average', 'trend line', 'prior period', 'exempt', 'non-exempt', 'hourly', 'salaried', 'level', 'S P M', 'color by', 'offer declined', 'accept rate', 'open reqs', 'open reqs line', 'openings', 'openings opened', 'new openings', 'reopened', 'right axis', 'hide line', 'turn off'],
    sections: [
      {
        heading: 'What counts as a hire',
        paragraphs: [
          'For Greenhouse data, a hire is a person marked as hired. That is the offer being accepted. The hire is dated by when they were marked hired. The ? beside the Hires panel title says so: "Dated by when they were marked hired."',
          'For data you imported from a file, a hire is dated by the hire date in the file. The panel\'s ? says that instead.',
          'The start date is not the hire date. A person who accepted but has not started yet is still a hire in the month they accepted.',
        ],
      },
      {
        heading: 'Expected hires from pending offers',
        paragraphs: [
          'The light part of a bar is expected hires. Each pending offer adds its chance of being accepted. The chance comes from your past offers that were accepted or declined. PlatoVue uses the most specific group that has enough history, such as the same hiring manager and level, then wider groups.',
          `The offer is placed in the period where the answer is likely to land. That is the offer date plus your usual days from offer to accept. If you have fewer than ${MIN_LAG_SAMPLE} answered offers to measure that, the offer goes in the current period.`,
          'An offer with no history to judge it by is shown as unestimated. It adds nothing to the total. It is never counted as zero in secret.',
          'A range that ended in the past shows no expected hires.',
        ],
      },
      {
        heading: 'Average and trend lines',
        paragraphs: [
          'The dashed line is the average hires per period. The solid line is the trend. Both use complete periods only. The period under way, a period the date range cuts short, and future periods are left out.',
          'Both start at the first period that holds a hire or an offer on record, the same first record the Overview uses to decide whether a prior period exists. Periods before it are left out, not counted as zeros: nothing was recorded then.',
          'The trend needs at least three complete periods. With fewer, you see the average only. If the fitted line would fall below zero hires, the trend is not drawn for that view and the legend says so, rather than bending the line at zero.',
          'To hide the average, the trend, the openings bars or the open reqs line, click its name under the chart. Click it again to bring it back. The chart remembers your choice in this browser.',
        ],
      },
      {
        heading: 'Openings opened bars',
        paragraphs: [
          'The gray bars beside the hires count the openings opened in each period, on the same scale as hires. Put side by side, they show whether hiring keeps up with new demand.',
          'Each opening counts on its own opened date. A req with three openings counts three. Reopening a req adds the one opening it opened, never a second req. A req with no opening records, such as one from a file import, counts once, at the date it opened.',
          'For the period under way, the bar counts openings so far. A period the date range cuts short counts only the days it shows. Future periods have no bar.',
          'Click a bar or a table row to see the reqs behind that period\'s openings and each opening\'s date.',
        ],
      },
      {
        heading: 'Open reqs line',
        paragraphs: [
          'The pink line counts the reqs open at the end of each period, read on the right-hand axis. For the period under way it counts the reqs open now. Future periods have no count.',
          'It is rebuilt from each req\'s opening date (its first opening, when it has one) and its close date. For the period under way it counts the reqs the ATS marks Open now, the same count as Open req status and Command Center; a role on hold is not counted. The ATS keeps no history of holds, so for earlier periods a paused role counts as open. A period the date range cuts short is counted at the last day it shows.',
          'A req that cannot be placed is left out, and the note under the chart says how many: no opening date, closed by its ATS status with no close date, closed before it opened, or open again with an old close date. A req the ATS still calls Open stays on the line even if every opening is hired.',
          'Click a bar or a table row to see the open reqs behind that period\'s count.',
        ],
      },
      {
        heading: 'The prior-period comparison',
        paragraphs: [
          'The pill beside the total compares with the same number of days just before your range. If your range is still running, both sides are cut at the same number of elapsed days.',
          'There is no comparison when the earlier range reaches back before your first recorded hire, or before the data window. A "vs 0" there would only show where the data starts.',
        ],
      },
      {
        heading: 'Color by',
        paragraphs: [
          'Color by has three choices: Hires (one color), Exempt status, and Level.',
          'Exempt status reads the Greenhouse job custom field exempt_status. The groups are Exempt, Non-exempt and Not recorded.',
          'Level reads the first letter of the job level when it is S, P or M followed by a number, such as "P3" or "M2". Anything else is shown as No level.',
          'The choices appear only when your jobs carry that field or level.',
        ],
      },
      {
        heading: 'Starts',
        paragraphs: [
          'Starts uses the start date on the accepted offer. Greenhouse does not say whether someone showed up. So "started" means the start date has passed. Today counts as started.',
          'Pending starts are start dates after today, whatever the date range. A hire with no start date is listed as "no start date recorded". It is never placed in a week.',
          'Weeks run Monday to Sunday.',
        ],
      },
      {
        heading: 'Offers: four states',
        bullets: [
          'Accepted: Greenhouse recorded the acceptance, or the person is a hire.',
          'Declined: the candidate said no to the offer. If a candidate withdrew after the offer went out and Greenhouse never settled the offer, that also counts as a decline.',
          'Closed: the application ended with the offer still out and no dated decision. The company rejected the person, moved them to another job, or they withdrew with no date after the offer. This is not the candidate answering. It is left out of the accept rate and is not "awaiting a decision".',
          'Pending: still waiting on the candidate.',
        ],
        links: [
          { label: 'Counting terms: reject, withdraw, decline', article: 'terminology' },
          { label: 'Every number opens its rows', article: 'every-number-opens-its-rows' },
          { label: 'Command Center', route: '/command-center' },
        ],
      },
    ],
    sources: [
      'services/hiringOutcomesService.ts (basisLabelFor, isHireInRange, comparison, awaitingStart)',
      'services/hiresTrendService.ts (hiresPace, MIN_LAG_SAMPLE, placement of pending offers)',
      'services/expectedHiresService.ts (fallback order, unestimated)',
      'services/startsService.ts, services/startDay.ts',
      'services/offerAnalysisService.ts (offerOutcomeOf)',
      'services/hireProfile.ts (exemptStatusOf, levelLadderOf)',
      'components/v2/HiresTrendV2.tsx (SPLIT_OPTIONS, splitAvailable)',
      'components/v2/StartsPanelV2.tsx',
    ],
  },
  {
    id: 'held-interviews',
    title: 'How held interviews are counted',
    area: 'counting',
    summary: 'What counts as an interview that was held, and what about interviews nobody booked in Greenhouse?',
    route: '/diagnose/interview-calendar',
    keywords: ['interviews held', 'screens held', 'completed', 'scorecard only', 'recorded by scorecard', 'unbooked', 'not scheduled', 'loop', 'interview hours', 'interview length', 'duration', 'median', 'estimated hours', 'counting rules'],
    sections: [
      {
        heading: 'Three ways an interview counts as held',
        bullets: [
          'Completed: Greenhouse marked the interview done.',
          'Held: it was booked, its start time passed, and an interviewer filed a scorecard against that slot.',
          'Recorded by scorecard only: nobody booked it in Greenhouse, but an interviewer filed a scorecard for it. It shows as "Recorded by scorecard, not scheduled in Greenhouse".',
        ],
        paragraphs: [
          'A scorecard counts as the only record of an interview when no booking of that person could be the one it answers. A booking is matched to a card by the same step, someone on the panel, and the card being filed after the slot started.',
        ],
      },
      {
        heading: 'How a scorecard-only interview is dated',
        paragraphs: [
          'It is dated by the day the card names. If the card names no day, it is dated by when the card was filed. It has no end time and no length on record.',
          'You can turn this off. In Settings, Counting rules, "Count interviews recorded by scorecard only" is on by default. When it is off, only interviews scheduled in Greenhouse count as held.',
        ],
        links: [
          { label: 'Counting rules', route: '/settings/counting-rules' },
          { label: 'Counting rules (settings guide)', article: 'settings-counting-rules' },
        ],
      },
      {
        heading: 'One count per loop',
        paragraphs: [
          'A loop is one interview, counted once. One candidate\'s records at one stage are one loop when they share a Greenhouse interview step, or fall on the same day. Two interviewers who each file a card for one screen make one screen.',
          'Different steps on different days stay separate loops. So do different stages.',
          'Counts of screens, HM screens and onsites per week or per hire count loops. A person\'s own screens or hours count the sittings that person sat.',
        ],
      },
      {
        heading: 'How long an interview took',
        paragraphs: [
          'A booked interview uses its booked length. An interview with no booking has no length on record, so PlatoVue estimates it for hours figures.',
          'The estimate is the person\'s own median booked length at the same stage. If they have none, it is your organization\'s median at that stage. If there is none of either, the length is unknown. It is never counted as 0 hours.',
          'Estimates are not saved as real lengths. The calendar still says "no end recorded". Hours figures say how much of the total is estimated.',
        ],
      },
      {
        heading: 'Unknown is not zero',
        paragraphs: [
          'If your data records no interview at a stage at all, the held count for that stage is unknown, not 0. The page says, for example, that screens held are unknown because the data has no recruiter screen interviews.',
          'Feedback and decision times never use a scorecard-only interview as their starting point, because it has no slot.',
        ],
        links: [
          { label: 'Interview steps', article: 'interview-steps' },
          { label: 'Data truth', article: 'data-truth' },
          { label: 'Interview calendar', route: '/diagnose/interview-calendar' },
        ],
      },
    ],
    sources: [
      'services/interviewCalendarService.ts (classifyInterviewSittings, isHeldStatus, couldAnswer, loopKeysOf, groupLoops, interviewStagesRecorded, heldUnknownReason)',
      'services/interviewLength.ts (header: slot, own-median, org-median, none)',
      'components/v2/ScorecardOnlyInterviewsSetting.tsx (label and hint)',
      'components/v2/CountingRulesSettings.tsx',
      'docs/unbooked-interviews-2026-10-11.md (R2, R4, R5), docs/scorecard-only-interviews-2026-10-10.md',
    ],
  },
  {
    id: 'interview-steps',
    title: 'Interview steps and milestones',
    area: 'counting',
    audience: 'admin',
    summary: 'What is a step, what is a milestone, and what happens when PlatoVue asks where a step should count?',
    route: '/settings/interview-steps',
    keywords: ['interview step', 'milestone', 'application review', 'video interview', 'executive approval', 'kit', 'interview kit', 'map step', 'ignore step', 'count like', 'needs an answer', 'email pacing', 'unmapped', 'no scorecard', 'not an interview', 'lunch', 'meet and greet', 'walk-out', 'tour', 'hosted'],
    sections: [
      {
        heading: 'Steps and milestones',
        paragraphs: [
          'A step is an interview name from Greenhouse, such as "Application Review". A milestone is one of four interview stages every number counts at: Recruiter screen, HM screen, Onsite and Final.',
          'Each step counts at one milestone, or is ignored. Names are compared with spaces trimmed and capital letters ignored.',
        ],
      },
      {
        heading: 'Until you answer',
        paragraphs: [
          'A step you have not answered counts at the stage Greenhouse places it. If Greenhouse places it at no interview stage, it is not counted.',
        ],
      },
      {
        heading: 'The question and its choices',
        paragraphs: [
          'When a step needs an answer, admins see a notice. It opens a question, "Where should these interview steps count?" You can also answer in Settings, Interview steps. Only an organization admin can answer; members do not see the question or the page.',
        ],
        bullets: [
          'Count it as its own step under a milestone you pick.',
          'Count it like another step you pick. It takes that step\'s milestone and follows it if that changes.',
          'Ignore it. It is counted in no interview number.',
        ],
      },
      {
        heading: 'Ignore or No scorecard',
        paragraphs: [
          'Some steps are not interviews: a lunch, a meet and greet, a walk-out, a tour. You have two ways to answer them.',
        ],
        bullets: [
          'Ignore: the step is counted nowhere. It leaves the interview calendar and every interview number.',
          'No scorecard: the step stays on the interview calendar, the role page and the candidate page, and counts toward who covered it on Interviewers. No one is ever owed a scorecard for it, and it never counts as an interview, a held interview or a vote.',
        ],
      },
      {
        heading: 'What your answer changes',
        bullets: [
          'Interview counts: screens, HM screens, onsites and finals held.',
          'Interview hours.',
          'Scorecard times.',
        ],
        paragraphs: [
          'It does not change the funnel. Stage entry, pass-through rates and stage counts stay as Greenhouse records them. An ignored step never removes a person from a stage they entered.',
        ],
      },
      {
        heading: 'Which steps get asked about',
        paragraphs: [
          'A step is asked about when you have not answered it, it has scorecards in your data window, and one of these is true: it was never booked in Greenhouse, or most of its scorecards have no stage Greenhouse places.',
          'The app and the email use the same rule. The app reads the data loaded in your browser and the email reads the server, so now and then one lists a step the other does not.',
        ],
      },
      {
        heading: 'The admin email',
        paragraphs: [
          'Each admin is emailed once for each new step that needs an answer. The email holds step names and counts only. It has no candidate data.',
          'Each admin sets their own pacing in Settings, Interview steps: Immediately (the default), Daily, Weekly or Off. Daily and weekly gather new steps into one email. With Off, you get no email, but the question still shows in the app.',
        ],
        links: [
          { label: 'Interview steps settings', route: '/settings/interview-steps' },
          { label: 'Interview steps (settings guide)', article: 'settings-interview-steps' },
          { label: 'Emails you may get', article: 'emails-you-may-get' },
          { label: 'How held interviews are counted', article: 'held-interviews' },
        ],
      },
    ],
    sources: [
      'services/interviewSteps.ts (normalizeKitName, stepMilestoneOf, header)',
      'services/interviewStepInventory.ts (needsAnswer rule)',
      'components/v2/interview-steps/InterviewStepsQuestion.tsx, InterviewStepsSettings.tsx (intro text, only an admin can change), stepChoice.ts (three choices, No scorecard), InterviewStepEmailSetting.tsx (pacing options)',
      'docs/interview-steps-2026-10-11.md (Scope, Refinements, Email pacing)',
    ],
  },
  {
    id: 'sourced-referral-inbound',
    title: 'Sourced, referral and inbound',
    area: 'counting',
    summary: 'How does PlatoVue decide whether an application was sourced, a referral or inbound?',
    route: '/diagnose/sourcers',
    keywords: ['sourced', 'sourcer', 'sourcing', 'prospecting', 'referral', 'inbound', 'credit', 'no credit', 'channel', 'source type', 'prospect', 'sourcers page'],
    sections: [
      {
        heading: 'The four groups',
        paragraphs: [
          'Every application lands in exactly one of four groups. They add up to all applications.',
        ],
        bullets: [
          'Sourced: credited to a person AND the channel shows sourcing.',
          'Sourced, no sourcer credit: the channel shows sourcing, but nobody is credited.',
          'Referrals: the channel is Referral, whoever is credited. Referrals are always their own group.',
          'Inbound: everything else, credited or not.',
        ],
      },
      {
        heading: 'What shows sourcing',
        paragraphs: [
          'The channel shows sourcing when Greenhouse says so: a source type of Prospecting, a source named for sourcing (such as "LinkedIn (Prospecting)" or "Internal Sourcing"), or a prospect a recruiter added before the person applied, when Greenhouse names no other channel for it.',
          'A prospect filed under another channel, such as Indeed, is inbound.',
        ],
      },
      {
        heading: 'Why a credit alone is not sourcing',
        paragraphs: [
          'Greenhouse credits every application to someone. That can be the sourcer who found the person. It can also be whoever loaded or moved a job-board, career-site, agency or internal application. For a referral, it is the employee who referred them.',
          'So a credit alone is not sourcing. A credited job-board application is inbound.',
          'The Sourcers page and the Productivity page use this one rule, so their sourced numbers agree.',
        ],
        links: [
          { label: 'Sourcers', route: '/diagnose/sourcers' },
          { label: 'Sourcers (page guide)', article: 'page-sourcers' },
          { label: 'Who gets credit for a hire', article: 'recruiter-credit' },
        ],
      },
    ],
    sources: [
      'services/enrichment/sourcedCredit.ts (header, showsSourcing, isSourcedCredit, isUncreditedSourced, isReferralApplication, isInboundApplication)',
      'services/enrichment/selectors.ts (getSourceCreditId)',
      'components/v2/sourcers/UncreditedSourcedNotice.tsx (UNCREDITED_LABEL)',
    ],
  },
  {
    id: 'req-health',
    title: 'Req health, ghost candidates and true time to fill',
    area: 'counting',
    summary: 'How does PlatoVue decide a req is stalled or a zombie, a candidate is stuck, and what is true time to fill?',
    route: '/diagnose/data-health',
    keywords: ['stalled', 'zombie', 'at risk', 'at-risk', 'ghost', 'ghost candidate', 'stagnant', 'abandoned', 'stuck', 'time to fill', 'TTF', 'true TTF', 'hygiene score', 'data health', 'data quality'],
    sections: [
      {
        heading: 'What counts as an open req',
        paragraphs: [
          'One rule on every page: a req is open when the ATS (Greenhouse) marks it Open. Command Center, Plan, Capacity, Forecasting, Open req status, Leader View, Data health, Hiring managers, the Recruiter page and the character sheets all count the same reqs.',
          'A req on hold (a Greenhouse draft) is not open. Leader View names the on-hold roles beside its count, for example "40 · 2 on hold, not counted", and still lists them in the table as Paused.',
          'Some open reqs look finished: every opening is hired, or there has been no activity for a long time. They stay in the count and are flagged "Looks finished" on Open req status and in a line under the Command Center open reqs count, with the advice to close them in Greenhouse. Zombie and stalled reqs are still found by the rules below.',
        ],
      },
      {
        heading: 'Req health',
        paragraphs: [
          'Only open reqs get a health status. A req on hold or closed does not. Activity means any event on the req or any candidate entering a stage on it.',
        ],
        bullets: [
          `Zombie: no activity for ${ZOMBIE_DAYS} days or more.`,
          `Stalled: no activity for ${STALLED_DAYS} to ${ZOMBIE_DAYS} days.`,
          `At risk: open ${AT_RISK_DAYS} days or more with fewer than ${AT_RISK_CANDIDATES} candidates. A stalled req that meets this becomes at risk. A zombie stays a zombie.`,
          'Active: none of the above.',
        ],
      },
      {
        heading: 'Ghost candidates',
        paragraphs: [
          'A ghost is an active candidate on an open req who has sat in one stage too long.',
        ],
        bullets: [
          `Stagnant: ${STAGNANT_DAYS} days or more in the current stage.`,
          `Abandoned: ${ABANDONED_STAGE_DAYS} days or more in the current stage.`,
        ],
      },
      {
        heading: 'True time to fill',
        paragraphs: [
          'Time to fill is the days from the opening the hire filled to the hire. True time to fill is the same median with hires on zombie reqs left out, and any req your team excluded by hand. The screen shows both so you can see the gap.',
          'A hire whose start the data does not give is left out of the median. It is never counted as 0 days.',
        ],
      },
      {
        heading: 'Hygiene score',
        paragraphs: [
          'The score is 60% the share of open reqs that are active and 40% the share of active candidates who are not stuck. A candidate with no stage-entry date cannot be judged, so they are left out of that share.',
          `A score of ${HYGIENE_SCORE_BANDS.good} or more is healthy. ${HYGIENE_SCORE_BANDS.fair} to ${HYGIENE_SCORE_BANDS.good - 1} needs attention. Below ${HYGIENE_SCORE_BANDS.fair} is poor.`,
          'If there is no open req, the score is unknown.',
        ],
        links: [
          { label: 'Data health', route: '/diagnose/data-health' },
          { label: 'Data health (page guide)', article: 'page-data-health' },
          { label: 'Data truth', article: 'data-truth' },
        ],
      },
    ],
    sources: [
      'services/reqHealthService.ts (isHealthAssessed, assessReqHealth, ghostStatusOf, ABANDONED_STAGE_DAYS, calculateTTFComparison, calculateDataHygieneSummary)',
      'types/dataHygieneTypes.ts (DEFAULT_HYGIENE_SETTINGS, HYGIENE_SCORE_BANDS)',
      'The 60/40 weights are literals in calculateDataHygieneSummary',
    ],
  },
  {
    id: 'pass-through-rates',
    title: 'Pass-through and conversion rates',
    area: 'counting',
    summary: 'How does PlatoVue count who entered a stage and who moved on to the next one?',
    route: '/diagnose/bottlenecks',
    keywords: ['PTR', 'pass-through', 'pass through', 'conversion', 'conversion rate', 'funnel', 'stage entry', 'stage change', 'screen to HM screen', 'onsite to offer', 'offer to hired', 'yield', 'drop-off'],
    sections: [
      {
        heading: 'What counts as entering a stage',
        paragraphs: [
          'A candidate enters a stage when any event moves them into it. That is not only a stage-change event. Greenhouse records interviews, offers, hires, rejections and withdrawals as their own kinds of event, each carrying the stage entered.',
          'Reading stage-change events alone would show an empty Offer stage for Greenhouse data. So every event with a destination stage counts.',
        ],
      },
      {
        heading: 'How a rate is counted',
        paragraphs: [
          'The group is everyone who first entered a stage inside your date range. They passed if they reached the next stage at any time, by an event, by their current stage, or by an offer or hire date on their record. Hires recorded only as a date still count as passing Offer to Hired.',
          'The rate is passed divided by entered. The funnel steps are Screen to HM screen, HM screen to Onsite and Onsite to Offer.',
        ],
      },
      {
        heading: 'The Offer step is the accept rate',
        paragraphs: [
          'The Offer step does not divide by everyone who got an offer. It is accepted divided by decided offers, accepted plus declined, the same rule as the Offer accept rate. A hire counts as accepted. A candidate who withdrew after the offer went out counts as declined.',
          'Offers still waiting for an answer, and offers closed with no candidate decision (the company rejected the person, moved them to another job, or they withdrew with no date), are in neither half. Each place that shows the rate prints them beside it, for example "26 pending" and "7 closed, no decision", and opens them in the drawer.',
          'Pipeline health, the Command Center funnel and Source mix read every offer for the people in view, while the Offer accept rate tile reads offers extended in the selected period. The rule is the same; the people counted can differ, so the numbers can differ for that reason alone.',
        ],
      },
      {
        heading: 'Skipped and unrecorded stages',
        paragraphs: [
          'A next stage with no record for the candidate is not a pass. That is true whether the stage was skipped or never logged.',
          'If your data records nobody reaching a stage at all, a rate into that stage is unknown, not 0%.',
          'Rejections, withdrawals and offer declines never count as entering a funnel stage.',
          'In Greenhouse, someone moved into Offer and then back to an earlier stage, with no offer ever sent, did not reach Offer. The move still shows on their own timeline.',
        ],
        links: [
          { label: 'Terms: reject, withdraw, decline', article: 'terminology' },
          { label: 'Data truth', article: 'data-truth' },
          { label: 'Every number opens its rows', article: 'every-number-opens-its-rows' },
        ],
      },
    ],
    sources: [
      'services/enrichment/stageEntry.ts (stageEnteredBy, groupStageEntries, collectStagesReached, visitCandidateStages)',
      'services/undoneOffers.ts (withoutUndoneOffers)',
      'services/metricsEngine.ts (calculateStageConversion, calculateFunnelConversionMetrics, funnelStagesRecorded)',
      'Dropped: the claim that skipped stages count as progress. The code does the opposite.',
    ],
  },
  {
    id: 'recruiter-credit',
    title: 'Who gets credit for a hire or a screen',
    area: 'counting',
    summary: 'Which recruiter is credited with a hire or a screen, and who appears in people lists?',
    route: '/diagnose/recruiter',
    keywords: ['credit', 'attribution', 'attributed', 'credited recruiter', 'req owner', 'unattributed', 'screen credit', 'interviewer', 'organizer', 'departed', 'placeholder', 'inactive', 'recruiter list'],
    sections: [
      {
        heading: 'Hires and other outcomes',
        paragraphs: [
          'An outcome goes to the recruiter credited on the application, when the data has one. Files you import can carry that column.',
          'Greenhouse does not send one. Its credit is for sourcing, not for the outcome. So a Greenhouse outcome goes to the recruiter who owns the req.',
          'There is one limit. A recruiter is not credited with an outcome that happened before they joined the ATS. That outcome is unattributed. It is not guessed.',
        ],
      },
      {
        heading: 'Screens',
        paragraphs: [
          'A screen is credited to the interviewer who sat it. Greenhouse also records the organizer, who booked it and is often a coordinator. The organizer is credited only when no interviewer is recorded. When neither is recorded, nobody is credited, but the screen still counts for the organization.',
          'A screen counts once, however many interviewers sat it. Greenhouse writes each user in two forms. PlatoVue reads them as the same person.',
        ],
      },
      {
        heading: 'Who appears in lists',
        paragraphs: [
          'People lists leave out departed users and placeholder users. A quiet recruiter, one with no open req, stays. Recruiter tables list people who own at least one req.',
          'Outcomes credited to someone with no row land in an Unattributed row, so the table still adds up to the number above it.',
        ],
        links: [
          { label: 'Recruiter', route: '/diagnose/recruiter' },
          { label: 'Sourced, referral and inbound', article: 'sourced-referral-inbound' },
          { label: 'Filters', article: 'filters' },
        ],
      },
    ],
    sources: [
      'services/enrichment/recruiterAttribution.ts (attributeRecruiters)',
      'services/enrichment/selectors.ts (getCandidateRecruiterId, makeActionableRecruiterFilter, makeActionableHMFilter, makeRecruiterRowFilter)',
      'services/enrichment/screenCredit.ts (header, recruiterFormOf)',
    ],
  },
  {
    id: 'terminology',
    title: 'Reject, withdraw and decline',
    area: 'counting',
    summary: 'What do reject, withdraw and decline mean in PlatoVue, and what are the hiring stages?',
    keywords: ['reject', 'rejected', 'withdraw', 'withdrew', 'withdrawn', 'decline', 'declined', 'disposition', 'canonical stage', 'stages', 'terminal', 'transferred', 'glossary'],
    sections: [
      {
        heading: 'Who said no',
        bullets: [
          'Reject: the company, recruiter or hiring manager says no to a candidate, at any stage.',
          'Withdraw: the candidate leaves the process before an offer.',
          'Decline: the candidate says no to an offer.',
        ],
        paragraphs: [
          'PlatoVue never says it "declined a candidate". The company rejects. The candidate declines an offer.',
        ],
      },
      {
        heading: 'How they show in the data',
        bullets: [
          'Disposition Rejected: the company rejected the candidate.',
          'Disposition Withdrew: the candidate withdrew before an offer.',
          'The offer-declined event: the candidate declined the offer.',
          'Other dispositions are Active, Hired, Transferred (moved to another req) and Incomplete.',
        ],
      },
      {
        heading: 'The hiring stages',
        paragraphs: [
          'Your ATS stage names are matched to these stages, in order: Lead, Applied, Screen, HM screen, Onsite, Final, Offer, Hired.',
          'Two more are ends of the road: Rejected, after the company says no, and Withdrew, after the candidate leaves.',
          'You can change how your stage names are matched in Settings.',
        ],
        links: [
          { label: 'Stage mapping', route: '/settings/stage-mapping' },
          { label: 'Hires, starts and offers', article: 'hires-starts-offers' },
          { label: 'Pass-through and conversion rates', article: 'pass-through-rates' },
        ],
      },
    ],
    sources: [
      'types/entities.ts (CanonicalStage, CandidateDisposition, EventType.OFFER_DECLINED)',
      'services/offerAnalysisService.ts (offerOutcomeOf)',
      'CLAUDE.md, Recruiting terminology',
    ],
  },
  {
    id: 'data-truth',
    title: 'Missing dates and unknown numbers',
    area: 'counting',
    summary: 'Why does PlatoVue show a dash or "unknown" instead of a zero?',
    route: '/diagnose/data-health',
    keywords: ['missing date', 'null', 'N/A', 'dash', 'unknown', 'not recorded', 'invented dates', 'fabricated', 'data truth', 'date sequence', 'invalid dates', 'zero', 'no data'],
    sections: [
      {
        heading: 'No invented dates',
        paragraphs: [
          'If a date is missing in your data, it stays missing. PlatoVue does not fill it with a guess.',
          'When a date is missing, any number built from it is missing too. You see a dash or "N/A", not 0.',
          'Hire, rejection and withdrawal dates come only from their own columns. If a file says a candidate was rejected but has no rejection date, the date stays empty and the import notes it.',
          'The built-in demo data is the only place with times PlatoVue made up.',
        ],
      },
      {
        heading: 'Unknown is not zero',
        paragraphs: [
          'Zero means PlatoVue looked and found none. Unknown means it could not tell.',
          'If your data records no interviews at a stage, the held count there is unknown. If nobody is recorded reaching a stage, a rate into it is unknown. A hire with no known start is left out of time to fill. An offer with no history to judge it by is shown as unestimated.',
        ],
      },
      {
        heading: 'Dates that cannot both be true',
        paragraphs: [
          'Some pairs of dates cannot both be right, such as an offer dated before the application. PlatoVue leaves those records out of the metric that needs them. Data health lists them, so you can fix them at the source.',
        ],
        links: [
          { label: 'Data health', route: '/diagnose/data-health' },
          { label: 'How held interviews are counted', article: 'held-interviews' },
          { label: 'Pass-through and conversion rates', article: 'pass-through-rates' },
        ],
      },
    ],
    sources: [
      'CLAUDE.md, Data truth policy',
      'services/csvParser.ts, greenhouseMegaReportParser.ts, icimsParser.ts (MISSING_TERMINAL_TIMESTAMP)',
      'services/eventGeneration.ts (allowSynthesis, demo only)',
      'services/diagnosticsService.ts and types/dataHygieneTypes.ts (DateSequenceIssue)',
      'services/interviewCalendarService.ts (heldUnknownReason), services/metricsEngine.ts (destinationRecorded), services/reqHealthService.ts (calculateTTFComparison)',
    ],
  },
];
