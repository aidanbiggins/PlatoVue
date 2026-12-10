// qualityHelpContent.ts
// Help content for the Quality page
// Written at a 5th grade reading level for clarity

import { HelpContent } from './HelpDrawer';
import { QUALITY_TARGETS } from '../../help/pageHelp/shared';
import { QUALITY_PAGE_HELP } from '../../help/pageHelp/reports';

// The page help moved to help/pageHelp; re-exported for the legacy Quality tab.
export { QUALITY_TARGETS, QUALITY_PAGE_HELP };


const T = QUALITY_TARGETS;

/**
 * An acceptance rate (0–1) in whole points that never rounds up across a
 * target line it sits under: 79.6% is under the 80% target, so it reads
 * "79%", not "80%" beside a below-target grade. Every other rate rounds as
 * usual. Quality's charts and the Velocity offer insight print it this way.
 */
export function acceptRatePoints(rate: number): number {
  const points = rate * 100;
  let shown = Math.round(points);
  for (const cut of [T.acceptCritical * 100, T.acceptHealthy * 100]) {
    if (points < cut && shown >= cut) shown = cut - 1;
  }
  return shown;
}


export const ACCEPTANCE_RATE_HELP: HelpContent = {
  whatYouSee:
    'The percentage of offers that candidates accept. This is a key indicator of offer competitiveness and process quality.',

  howItWorks:
    'We count offers extended and offers accepted over your date range. The rate is accepted divided by extended. We break down by decline reason when available.',

  whatToLookFor: [
    'Overall rate compared to your target (usually 80%+)',
    'Trends over time - is it improving or declining?',
    'Differences by role, level, or recruiter',
    'Common decline reasons that can be addressed',
  ],

  watchOutFor: [
    'Small numbers can swing the percentage dramatically',
    'Competitive markets have lower acceptance rates',
    'Counter-offers may be out of your control',
    'Some decline reasons (relocation, timing) aren\'t about the offer',
  ],
};

export const CANDIDATE_EXPERIENCE_HELP: HelpContent = {
  whatYouSee:
    'Indicators of how candidates experience your hiring process: time to respond, interview burden, and communication clarity.',

  howItWorks:
    'We measure touchpoints: how long candidates wait, how many interviews they do, whether they get timely updates. Poor experience leads to drop-offs and declined offers.',

  whatToLookFor: [
    'Long waits between stages (candidate cooling off)',
    'Too many interview rounds (candidate fatigue)',
    'Stages where candidates withdraw most often',
    'Correlation between experience metrics and acceptance',
  ],

  watchOutFor: [
    'Not all candidate experience is captured in data',
    'Some complexity is necessary for good hiring decisions',
    'Candidates have different expectations by role level',
    'Surveys and feedback provide richer information',
  ],
};
