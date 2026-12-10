/**
 * Help and fixed sentences for the Productivity page (Diagnose > Activity).
 * Every line is a Signal, an Explanation or a Decision.
 */

import { ACTIVITY_BANDS } from '../../../types/recruiterProductivityTypes';


export const PRODUCTIVITY_COPY = {
  weightedTip:
    'Weighted: each count carries its role’s complexity score (level × market × niche × hiring-manager pace). Outreach has no role, so it stays raw.',
  screensTip: 'A booked screen whose time has passed counts once Greenhouse marks it done or a scorecard is filed.',
  offersTip: 'PlatoVue records an offer only once it has a sent date in Greenhouse, so an offer still being drafted or approved shows only as “in the Offer stage, nothing sent”.',
  sourcedBothTip: 'A sourced candidate counts for both their sourcer and their recruiter; the team total counts each once.',
  unattributedTip: 'Credited to someone without a row (a referrer, a hiring manager, a departed recruiter) or to no one.',
  connectJuicebox: 'Connect Juicebox to see reply rates.',
  scorecardsNote: `A scorecard is owed once its interview ended ${ACTIVITY_BANDS.scorecardGraceHours} hours ago with no card matched to that interviewer. Late cards came in after that; not due are still inside it; unchecked sittings name no interviewer.`,
  untouchedNote: `Active candidates on these roles with no logged action for ${ACTIVITY_BANDS.nudgeDays} days or more, as of today. An interview booked for later is not activity.`,
  backlogNote: `Applications in the applied stage for more than ${ACTIVITY_BANDS.backlogDays} days, as of today, grouped by role.`,
} as const;
