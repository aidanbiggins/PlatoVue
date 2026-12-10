// Interview recordings (BrightHire; Metaview once checked): the sentences
// behind the Interviewers page's Recordings view, its tiles, the Interview
// calendar drawer's recording line, Data Health's Interview recordings
// panel and Settings › Interview recordings. One wording, one place: the page
// help, the panel "?", the tiles and the Help article read them from here.
// The rules are services/interviewRecordingAnalytics.ts; how a call matches
// a booking is shared/interviewRecordingMatch.ts.

import type { PanelHelp } from '../panelHelp';

/** The Recordings view's tiles and columns, one sentence each. */
export const INTERVIEW_RECORDINGS_TILE_HELP = {
  calls: 'Calls the recording tool recorded that started in the date range, on roles in your filters. A call with several interviewers counts once here and once for each of them in the table.',
  hours: 'The recorded lengths added up. A call the tool gave no length for is counted as a call but left out of the hours.',
  recordedVsBooked: 'Median recorded minutes beside median booked minutes, over the same calls: those matched to a Greenhouse interview, with a recorded length and a booked end.',
  startedAfter: 'Median minutes from the booked start to the start of the recording, over calls matched to a Greenhouse interview. Below zero means the recording began before the booked start.',
  coverage: 'Held interviews in the date range that a recording matched, out of the held interviews sat by people whose calls have recordings in the range. Interviews sat only by people with no recordings are left out, since the connected account may not see their calls. Two recordings of one interview count it once.',
};

/** The Recordings view's "By stage" table "?" (also in the page help, through INTERVIEW_RECORDINGS_HELP). */
export const INTERVIEW_RECORDINGS_BY_STAGE_HELP =
  'Recorded calls grouped by the stage name the recording tool gave them, not by the Greenhouse stage. A call with no stage in the tool is listed as No stage given.';

/** The scope line when the date range starts before the sync's reach. */
export const RECORDINGS_SYNCED_FROM_HELP =
  'The counts cover only the days the sync has read. It reads the most recent days first and older calls over the next syncs, so the counts start on the oldest synced day and stop at the last sync. An interview held after the last sync is not counted as unrecorded.';

/** The Recordings view's "?" and its part of the Interviewers page help. */
export const INTERVIEW_RECORDINGS_HELP: PanelHelp = {
  lead: 'Recorded interview calls by interviewer and stage, beside the Greenhouse interviews they matched.',
  points: [
    'Only calls the connected account can see in the tool are here. No recording never means not held.',
    'A call matches a Greenhouse interview by its requisition number, start time and interviewers.',
    'Coverage: held interviews on this page that a recording matched. Recruiter screens are not counted here.',
    'A dash means not known, never 0%: the account may not see that person\'s calls.',
  ],
  details: [
    'Calls that match no Greenhouse interview are still counted as calls, and listed as such in each drawer.',
    'Held follows Greenhouse, as everywhere on this page: a recording never turns a booking into a held interview.',
    'Coverage leaves out recruiter screens and interviews recorded by scorecard only, since neither is a held interview on this page. A recruiter\'s recorded screens show as calls with no coverage.',
    'Recordings follow the date range by when they started, and the role filters by their requisition; a call with no PlatoVue role is left out while a role filter is on.',
    RECORDINGS_SYNCED_FROM_HELP,
    INTERVIEW_RECORDINGS_BY_STAGE_HELP,
    'Metaview numbers stay on Settings › Interview recordings until a sync is checked against a real account.',
  ],
};

/** The Interview calendar drawer's recording line, as words. */
export const RECORDING_LINE = {
  notHeld: 'Recorded, not marked held in Greenhouse',
};

/** Data Health's Interview recordings panel "?". */
export const INTERVIEW_RECORDINGS_DATA_HEALTH_HELP =
  'Every call the connected recording tool synced, whatever the date range and filters, and how each matched a Greenhouse interview: matched to a booking, no booking that fits its time and interviewers, bookings PlatoVue cannot tell apart, or no requisition PlatoVue knows. Select a number to see its calls.';

/** How a synced call matched a Greenhouse interview, one sentence per tile: Data Health's tiles, Settings' Coverage tiles and the Help article. */
export const RECORDING_MATCH_HELP = {
  all: 'Every call the connected account can see in the tool, as the last sync stored it.',
  matched: 'The call fits a Greenhouse interview booking on its requisition at that time, with one of its interviewers when PlatoVue knows them. When PlatoVue knows the interviewers and interviews for more than one candidate fit, the one that starts closest to the call is picked. A cancelled booking is used only when no live booking fits.',
  noBooking: 'The requisition is known, but no Greenhouse interview booking fits the call\'s time and interviewers.',
  ambiguous: 'PlatoVue cannot tell which interview the call is, so none is picked: interviews for two different candidates start within a minute of each other, or none of the call\'s interviewers is known in PlatoVue and interviews for more than one candidate fit.',
  noReq: 'The tool gave no requisition number, or one that matches no requisition in PlatoVue.',
};
