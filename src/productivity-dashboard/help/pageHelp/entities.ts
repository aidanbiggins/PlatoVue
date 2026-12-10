// Help for the pages of one thing (a hiring manager, a candidate) and for the
// panels every such page shares (components/v2/entity). The rules are the
// ones services/phoneBriefService applies, in the words the phone's drawers
// use (components/v2/phone/phoneEvidence), so the phone, the panels' "?" and
// the help drawers say the same thing.

import type { SubViewHelpContent } from '../../components/v2/SubViewHeader';
import { DEFAULT_HM_RULES } from '../../config/hmRules';
import { helpText, type PanelHelp } from '../panelHelp';

/**
 * Needs a move, in the one short help format. The candidate page lists parked
 * as its own row, so the shared panel's parked sentence is kept apart.
 */
const NEEDS_A_MOVE_CORE: PanelHelp & { details: readonly string[] } = {
  lead: 'Who needs a move, and whose move it is. Listed in this order.',
  points: [
    'Offer not sent: at Offer with no offer out.',
    'Stuck after a yes: every scorecard so far says yes, but they are past the usual time with nothing booked.',
    'Past usual time: at the recruiter screen, HM screen, onsite or final for longer than usual.',
    'Scorecard owed: an interview in your date range ended 48 hours ago or more, and an interviewer has not filed their card.',
  ],
  details: [
    'The usual time is the stage\'s historical median. Past it means beyond that median times your workspace\'s stale multiplier.',
    'Whose move: the recruiter at the recruiter screen, the hiring manager at HM screen, onsite and final, and the interviewer for a scorecard.',
    'A scorecard row is one interview of one application on one day: every card owed on it, whoever owes them, with the oldest card\'s wait.',
    'On a role page, one candidate\'s owed scorecards fold into one row that opens to each interview.',
    'A lunch, greet or walk-out owes no card once its step is set to No scorecard in Settings › Interview steps.',
  ],
};

/** The shared Needs a move panel's "?" (components/v2/entity), and its part of each page's help. */
export const NEEDS_A_MOVE_HELP: PanelHelp = {
  ...NEEDS_A_MOVE_CORE,
  details: [...NEEDS_A_MOVE_CORE.details, '30 days or more in a stage with nothing booked is parked and left out of the list.'],
};

/** The shared Close to offer panel's "?", and its part of each page's help. */
export const CLOSE_TO_OFFER_HELP: PanelHelp = {
  lead: 'Who is closest to an offer, likeliest first.',
  points: [
    'At onsite or final, and every scorecard so far says yes.',
    'On time for the stage, or an interview is booked.',
    'Offer chance: how often similar applications reached an offer from this stage. History, not a promise.',
  ],
  details: [
    'Anyone at Offer with nothing sent is listed in Needs a move instead.',
    'No recorded stage-entry date, or no usual time for the stage yet: listed last, never called on time.',
    'Similar applications: the closest kind of role with 30 or more past applications.',
  ],
};

/**
 * How each shared panel counts, as one string for the page help drawers that
 * splice it in. Each starts with the panel's name, so a reader of a long
 * paragraph can tell which panel the sentences describe.
 */
export const ENTITY_PANEL_HELP = {
  needsAMove: `Needs a move: ${helpText(NEEDS_A_MOVE_HELP)}`,
  closeToOffer: `Close to offer: ${helpText(CLOSE_TO_OFFER_HELP)}`,
} as const;

const hmDays = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

/**
 * One hiring manager's page: how each panel counts, behind its "?". The page
 * help below carries the same sentences. The pending-action rules are the
 * Hiring managers page's (HIRING_MANAGERS_PAGE_HELP), in its words.
 */
export const HIRING_MANAGER_PANEL_HELP = {
  waiting: `Waiting on them is live: what is pending today. It reads the Hiring managers page for this person: the roles where they are the listed hiring manager, open at some point in the date range, in the master filters other than Hiring managers. Feedback is due ${hmDays(DEFAULT_HM_RULES.feedbackDueDays)} after an interview. A resume review is due after ${hmDays(DEFAULT_HM_RULES.hmReviewDueDays)} in HM review. A decision is due after ${hmDays(DEFAULT_HM_RULES.decisionDueDays)} at the final step. Review wait is the median days a candidate spent in HM review, for stays that ended in the date range. Feedback wait (an interview to its scorecard) and decision wait (the last interview to an offer or a rejection) are their HM friction readings, over every role where they are the listed hiring manager open in the date range, whatever the other filters. A role with several hiring managers counts here for the one listed first.`,
  roles: 'Their roles are live: the open roles where they are a hiring manager (a role can have several), in the master filters other than Hiring managers. Review queues are left out. The count beside the title is the open roles, as Open req status counts them; a role on hold is listed but counted apart, beside it. Days open counts calendar days from the open date. Pipeline health is Open req status\'s role coverage: green is at least 80% modeled coverage and enough expected acceptances, yellow at least 50% coverage but below green, red below 50%, grey incomplete evidence, unknown openings or a paused role. The next step is the one Open req status gives the role.',
  results: 'Results are outcomes in the date range on every role where they are a hiring manager, open or closed, in the master filters other than Hiring managers. Hires are counted as the Command Center counts them, with the full hire history, credited to the recruiters in your filters. Offers are offers extended in the range. Accept rate is accepted offers over decided offers (accepted plus declined), with the two counts under the rate ("1 of 2 decided"); pending offers are left out of the rate. Time to fill is the median days from the opening a hire filled to the hire.',
  interviewing: 'Scorecards they owe are their own, as an interviewer on any role: an interview held in the date range, 48 hours past, with no card from them. It reads the Productivity follow-ups, so every master filter applies, Hiring managers included. Interview load opens their Interviewers page.',
} as const;

/** The tiles' "?": each the panel's own sentence for that number. */
export const HIRING_MANAGER_TILE_HELP = {
  feedbackDue: `Interviews on their open roles with no scorecard yet, for candidates still in process. Feedback is due ${hmDays(DEFAULT_HM_RULES.feedbackDueDays)} after the interview; past that it is overdue.`,
  reviewDue: `Candidates in HM review on their open roles for more than ${hmDays(DEFAULT_HM_RULES.hmReviewDueDays)}, with no screen held yet.`,
  decisionDue: `Candidates waiting on their decision: at the final step for more than ${hmDays(DEFAULT_HM_RULES.decisionDueDays)}, or in HM review for more than ${hmDays(DEFAULT_HM_RULES.hmReviewDueDays)} after a screen was held.`,
  feedbackWait: 'Median time from an interview to its scorecard, over every role where they are the listed hiring manager open in the date range.',
  reviewWait: 'Median days a candidate spent in HM review, for stays that ended in the date range.',
  decisionWait: 'Median time from the last interview to an offer or a rejection, over every role where they are the listed hiring manager open in the date range.',
  hires: 'Hires in the date range on their roles, counted as the Command Center counts them.',
  offers: 'Offers extended in the date range on their roles.',
  acceptRate: 'Accepted offers over decided offers (accepted plus declined), among offers extended in the date range on their roles.',
  timeToFill: 'Median days from the opening a hire filled to the hire, for hires in the date range on their roles.',
  scorecardsOwed: 'Their own scorecards as an interviewer: an interview held in the date range, 48 hours past, with no card from them.',
} as const;

export const HIRING_MANAGER_PAGE_HELP: SubViewHelpContent = {
  description: 'One hiring manager on one page: what to do first, then their roles, their results and their interviewing.',
  howItWorks: `The person comes from the address; this page does not read or change the Hiring managers filter. Every other master filter applies, and live panels and results never mix: Needs a move, Close to offer, Waiting on them and Their roles are what stands today; Results follow the date range. ${ENTITY_PANEL_HELP.needsAMove} ${ENTITY_PANEL_HELP.closeToOffer} ${HIRING_MANAGER_PANEL_HELP.waiting} ${HIRING_MANAGER_PANEL_HELP.roles} ${HIRING_MANAGER_PANEL_HELP.results} ${HIRING_MANAGER_PANEL_HELP.interviewing}`,
  whatToLookFor: [
    'Candidates waiting on this hiring manager after every scorecard said yes',
    'Offers at the Offer stage with nothing sent',
    'Feedback, reviews and decisions past due on their roles',
    'Roles whose pipeline health is red',
  ],
  watchOutFor: [
    'A wait needs a recorded move into the stage and a usual time for it; without both it is not called late',
    'Paused roles and review queues are left out of the what-to-do panels',
    'A role with several hiring managers counts for each in Their roles and Results, but only for the one listed first in Waiting on them',
    'For a member with fixed filters, the feedback and decision waits show only when every role they cover is inside those filters',
  ],
};

/** How each panel of the candidate page counts, behind its "?". The page help below carries the same sentences. */
export const CANDIDATE_PANEL_HELP = {
  header: 'The recruiter is the one the application\'s outcome is credited to: the person the ATS credits on it, else the role\'s recruiter unless they joined the ATS after the outcome. Days in stage are calendar days from the recorded move into the current stage, as Open req status counts them; with no recorded move the count is left blank.',
  whatToDo: `What to do reads the open role's live pipeline, the same lists the phone and Open req status use, not the date range. ${helpText(NEEDS_A_MOVE_CORE)} 30 days or more in a stage with nothing booked is parked, listed as its own row: most likely it needs closing in Greenhouse. Under the rows, where it stands now; a figure a row already gives (the same days in the stage, the same person whose move it is) is not repeated. A closed application (hired, an offer declined, rejected by the company, withdrawn by the candidate, or moved to another role) has nothing left to do; the header says how and when it closed. The offer chance is how often similar applications reached an offer from this stage before; it is history, not a promise.`,
  timeline: 'Every stage the application entered, from its recorded moves: any record that names the stage it moved to counts, and a run of records in the same stage is one step, dated by the first. A record into a stage behind the furthest one it reached (a scorecard filed late, say) is not a move unless it is a recorded stage change. A stage it reached with no recorded move takes the date the application itself holds (applied, offer sent, hired, rejected, withdrew), or none. Days are calendar days to the next move. The stage an open application is in now shows its days so far, the header\'s count, when the header counts from the day that stage was entered here; otherwise it has no day count. Dates that cannot both be true (an offer dated before the application, say) are left off and named, with no day count to or from them; nothing is reordered or corrected. A move dated after today is left out.',
  interviews: 'Each interview on the application, as the interview calendar records it: held means Greenhouse marked it complete or a scorecard was filed for it. Beside each interviewer, in the role page\'s words: their filed scorecard\'s overall recommendation as Greenhouse recorded it (a dash when none was), owed until they file it, overdue once it is past due, or not filed once the application has closed. Strong yes counts as yes and definitely not as no, and no decision is not a vote. The counts beside the title open every filed scorecard, and every card still owed, one row per interviewer.',
  offer: 'The offer on this application, by the Offers rules: out means sent and still waiting on the candidate; closed means the application closed with the offer out and no decision recorded. Days out are calendar days since it was sent. At Offer with nothing sent means the application is in the Offer stage and no offer has gone out. Pay shows only to people allowed to see offer pay.',
  otherApplications: 'The same person\'s other applications in the loaded data, matched on the ATS person id. Each row opens that application\'s page. A role whose title another role here shares, this page\'s own included, shows its req number under the title.',
} as const;

export const CANDIDATE_PAGE_HELP: SubViewHelpContent = {
  description: 'One application on one page: who it is, what to do about it first, then everything that happened on it.',
  howItWorks: `The page reads this one application from the loaded data; its address carries only the application id, never a name. Names show only to people allowed to see candidate names, and follow the Mask data setting. ${CANDIDATE_PANEL_HELP.header} ${CANDIDATE_PANEL_HELP.whatToDo} ${CANDIDATE_PANEL_HELP.timeline} ${CANDIDATE_PANEL_HELP.interviews} ${CANDIDATE_PANEL_HELP.offer} ${CANDIDATE_PANEL_HELP.otherApplications}`,
  whatToLookFor: [
    'Time in the current stage against the usual time for it',
    'Whose move it is',
    'Scorecards still owed, and how the panel voted',
    'An offer near its expiry',
  ],
  watchOutFor: [
    'An application deleted in the ATS, or outside the data the app loaded, has no page',
    'Missing dates stay missing: a day count shows only when the move into the stage is recorded',
    'The live lists cover open roles only; a paused role or a review queue has none',
  ],
};
