// Help for Character sheets: each recruiter's strengths as RPG-style stats.

import type { HelpContent } from '../../components/common/HelpDrawer';
import { CAPACITY_CONSTANTS } from '../../types/capacityTypes';

const MIN_N = CAPACITY_CONSTANTS.MIN_N_FOR_FIT_PAIR;
const K = CAPACITY_CONSTANTS.SHRINKAGE_K;

export const characterSheetsHelp: HelpContent = {
  whatYouSee:
    'One sheet per recruiter, with six stats scored from 1 to 20 against the other recruiters in view. STR (Volume) is the screens they held a week, counted the way Command Center counts them, against what other recruiters held on the same kinds of reqs, for the weeks this recruiter\'s own reqs inside the filters were open. Screens they sit on a colleague\'s req count as extra work and never raise their own bar. DEX (Tempo) is how fast things move: days from application to the hiring manager screen, time to fill, and days from the opening to the day the person later hired applied. CON (Endurance) is the share of their open reqs that are not stalled. INT (Slate) is screened candidates who pass the hiring manager screen. WIS (Judgment) is onsite candidates who get an offer. CHA (Closing) is decided offers the candidate accepted. Each stat shows the recruiter\'s figure beside the figure expected on the same kinds of reqs. The stats sit on the same lines in every card, so you can read across a row to compare.',

  howItWorks:
    `Every stat is a number the Recruiter page already counts, over the master date range and filters, and every one opens the candidates or reqs behind it. Each stat is compared like for like. For every candidate, offer or req a recruiter worked, the sheet looks up what other recruiters got on the same kind of req: first the same function, then the same function and level, then the same function, level and hiring manager. A narrower group with little data leans on the wider one (by ${K} cases' worth), so a hiring manager seen twice barely moves it. A recruiter's own results never set their own expectation, and the expectation always comes from every recruiter, even when the Recruiters filter narrows the view. The stat is how far the recruiter beat or trailed that expectation, pulled toward zero when it rests on few cases. Speeds are compared on a log scale, so ten days faster on a 20-day req counts for more than on a 200-day one, and faster scores higher. The score is the recruiter's place among the recruiters in view: 1 is the lowest, 20 the highest, ties share a place, and when everyone is level nobody gets a score. A stat needs ${MIN_N} cases to score; under ${Math.ceil(MIN_N * 1.5)} it is marked as a thin sample. Tempo is ranked once, on its parts with enough cases combined (each part's lead or lag on the same scale), so its parts are never ranked against different people. Luck says how much of the sheet could be chance, not how lucky the recruiter is: low when every scored stat rests on a solid sample, some when one is thin, high when fewer than half the stats can be scored. Req difficulty (the median complexity score of their open reqs, beside the team's) is shown for context only; the stats are adjusted by the comparison above, not by it.`,

  whatToLookFor: [
    'Read across a row: the same stat sits on the same line in every card. Sort by a stat to line the strongest up first.',
    'On a phone the page opens on the table, one short card per recruiter. Tap one to open their sheet, or choose Sheets under View to read them all.',
    'The shape of a sheet, not one number: a strong closer with a light load, or a high-volume recruiter whose slate struggles at the HM screen.',
    'Who to give a hard req: high CHA, WIS and DEX, with room in their open req load.',
    'Low CON: reqs going quiet, which often means too many reqs or slow hiring managers.',
  ],

  watchOutFor: [
    'Scores rank the recruiters in view. Filter to one team and the scores re-rank within it, though each expectation still comes from everyone.',
    'A short date range leaves many stats unscored. Widen it to score more of each sheet.',
    'Application to HM screen includes the time a hiring manager takes to schedule; comparing on the same hiring manager accounts for most of it.',
    'Opening to the hire\'s application counts every hire, sourced or inbound. A hire who applied before the opening (moved from another req) is left out and listed.',
  ],
};
