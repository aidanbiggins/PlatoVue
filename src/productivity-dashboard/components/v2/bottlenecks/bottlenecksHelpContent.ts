// bottlenecksHelpContent.ts
// Help for the Bottlenecks page and its three panels, written from what the
// page shows: the stay rule, the SLA targets from Settings, who owns a delay,
// and the state when nothing can be timed. 5th-grade reading level.

import { HelpContent } from '../../common/HelpDrawer';
import { SLA_THRESHOLDS } from '../../../types/slaTypes';


export const BOTTLENECK_STAGES_HELP: HelpContent = {
  whatYouSee:
    'The stages where candidates wait longest, worst first. Each row shows the median stay, the response target, how many stays broke it, and a score.',

  howItWorks:
    'The score is the median time in the stage, times the share of stays over the target, times the log of how many candidates went through, divided by the target hours. A long wait for many people scores highest. Open a stage to see the stays that passed the target and the stays within it.',

  whatToLookFor: [
    'Red: 50% or more of the stays at this stage broke the target',
    'Amber: 25% to 49% did',
    'Blue: under 25% of the stays broke the target',
    'The breached-over-measured count, so a high rate on three candidates reads as three',
  ],

  watchOutFor: [
    'Two of three stays breached (67%) looks worse than 20 of 100 (20%); check the count before the rate',
    'The target is the one set in Settings, Response targets; change it there, not here',
    'A stage candidates are still in is timed to today, so its median grows until they move',
    `A stage needs ${SLA_THRESHOLDS.MIN_CANDIDATES_PER_STAGE} or more timed stays to be ranked, and the panel shows the top five; a stage with no response target is timed against a 72-hour default`,
  ],
};

export const SLA_BREACH_SUMMARY_HELP: HelpContent = {
  whatYouSee:
    'Who owns the delays: breaches added up for hiring managers, recruiters and TA ops, then the people with the most.',

  howItWorks:
    'Each stage names an owner type in its response target. A breach at that stage is credited to that owner on the requisition: the hiring manager, the recruiter, or TA ops. The leaderboard lists owners with three or more breaches; the totals above it count every breach. Each number opens the stays behind it.',

  whatToLookFor: [
    'Which owner type carries most of the breaches',
    'One person with many breaches, especially across several reqs',
    'The same owner and the same stage, again and again',
  ],

  watchOutFor: [
    'A high count can mean a high volume of candidates, not a slow owner',
    'Some owners carry harder roles that naturally take longer',
    'One difficult req can put one owner at the top',
    'Owners with fewer than three breaches are in the totals but not in the list',
  ],
};

export const BREACH_TABLE_HELP: HelpContent = {
  whatYouSee:
    'The requisitions with breaches, most breaches first, with the stage where the worst one happened and who owns it.',

  howItWorks:
    'For each req the page counts stays over their response target and adds up the hours over target. The worst stage is the one with the longest single breach. Open a row to see every stay on the req, breached or not.',

  whatToLookFor: [
    'Reqs with several breaches at the same stage: a process problem, not one slow candidate',
    'Old reqs with many breaches; the days-open column sits beside the count',
    'The owner named on the worst stage, who can unblock it',
  ],

  watchOutFor: [
    'A hard-to-fill req can breach without anyone being slow',
    'Breach hours add up across every stage on the req',
    'A breach stays counted after the candidate moves on; it records that the wait happened',
    'Create actions adds one action per breached req to the Command Center queue; it does not change the data',
  ],
};
