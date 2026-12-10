/**
 * Page articles for the pages whose in-app help is computed from live data
 * (recruiterPageHelp, interviewerHelp, sourcerHelp, calendarHelp), so the
 * drawer text cannot be imported as a constant. These say the fixed part of
 * what each drawer says, without the report's own numbers. The drift tests
 * compare the ids with pageMeta.ts keys and the routes with ROUTE_CONFIG.
 *
 * Ids are 'page-' plus the exact pageMeta.ts key.
 */
import type { HelpArticle } from '../types';

export const WRITTEN_PAGE_ARTICLES: HelpArticle[] = [
  {
    id: 'page-diagnose:recruiter',
    title: 'Recruiter',
    area: 'pages',
    summary: "How is each recruiter's pipeline and outcome?",
    route: '/diagnose/recruiter',
    keywords: ['recruiter page', 'recruiter detail', 'recruiter scorecard', 'weighted hires', 'screen yield', 'productivity index', 'weighted output per req', 'stalled reqs', 'recruiter performance', 'workload'],
    sections: [
      {
        heading: 'What you see',
        paragraphs: [
          'Workload, outcomes and pipeline health for one recruiter or for the whole team.',
          'Eight tiles sit at the top: hires, weighted hires, offers, offer accept rate, open reqs, stalled reqs, screen yield and weighted output per req.',
        ],
        bullets: [
          'Weighted hires per open req, by week.',
          'Weekly activity.',
          'The funnel and req aging.',
          'Where time is going. This one shows for a single recruiter at a time.',
          'The requisitions table.',
        ],
      },
      {
        heading: 'How the numbers are counted',
        bullets: [
          'Hires, offers, weighted hires and the funnel go to the recruiter credited on the application. If none is credited, they go to the req owner.',
          'Open reqs, stalled reqs, aging and the requisitions table are the reqs this recruiter owns.',
          'Req aging counts those open reqs by days open as of today, whatever the date range; a req with no opened date is not aged, and the panel says how many.',
          'Weighted hires count each hire by how complex its req is. A hire on a harder req counts for more.',
          'A stalled req has had no candidate activity for the number of days your workspace sets for stalled reqs.',
          'Screen yield is the share of judged screens that moved the candidate to HM screen or further.',
        ],
        links: [
          { label: 'How recruiter credit works', article: 'recruiter-credit' },
          { label: 'Req health: stalled and zombie reqs', article: 'req-health' },
        ],
      },
      {
        heading: 'What to look for',
        bullets: [
          "A weighted output per req well below the team's.",
          'Several weeks in a row of low weighted hires per open req.',
          'Many open reqs with little weekly activity.',
          'Stalled reqs, and reqs in the older aging buckets.',
        ],
      },
      {
        heading: 'Watch out for',
        bullets: [
          'New recruiters need time to ramp before you compare them.',
          'Harder reqs take longer. Weighted hires allow for that. Plain hires do not.',
          'A recruiter who took over reqs from someone else inherits their age.',
        ],
        links: [
          { label: 'Click any number to see its rows', article: 'every-number-opens-its-rows' },
          { label: 'Filters', article: 'filters' },
        ],
      },
    ],
    sources: [
      'components/v2/recruiterHelp.ts (recruiterPageHelp)',
      'components/v2/RecruiterDetailTabV2.tsx',
      'components/v2/pageMeta.ts (diagnose:recruiter)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'page-diagnose:interviewers',
    title: 'Interviewers',
    area: 'pages',
    summary: 'Who is carrying the interview load, and who owes scorecards?',
    route: '/diagnose/interviewers',
    keywords: ['interviewer load', 'interview load', 'scorecards owed', 'scorecard latency', 'panel', 'fragile panel', 'interview hours', 'budget', 'reschedules', 'coordinator', 'concentration', 'gini', 'kit'],
    sections: [
      {
        heading: 'What you see',
        paragraphs: [
          'Who carries the interview load, how evenly it is shared, whether scorecards come back on time, and what is booked ahead.',
          'Pick a view at the top: Org, Coordinator, Recruiter, Interviewer or Reschedules. The Org view carries no names. The other views show the same rows for the person you pick.',
          'On a phone the five views are one picker at the top of the page, and on the Interviewer view the person picker sits beside it.',
          'Volume, hours and scorecards are measured over the date range, with the last seven days beside them. Booked load looks four weeks ahead from today. All master filters apply.',
        ],
        links: [{ label: 'Filters', article: 'filters' }],
      },
      {
        heading: 'How the numbers are counted',
        bullets: [
          'Interviews are completed interview records from the ATS. The organization total counts each panel once. A person\'s row counts the interviews they attended. Recruiter screens are recruiter load and are not counted here.',
          'An interview recorded by scorecard only counts as one interview, dated by the day the scorecard names, with an estimated length. An admin can turn this off in Counting rules.',
          'Hours are the booked slot length. If an interview has no booked length, it uses that person\'s median length for the stage, then the organization\'s median. If nothing is booked at that stage, the interview counts but its hours are left out. No prep or debrief time is added.',
          'Booked means interviews still on the calendar, by the week they fall in.',
          'Hosted counts the steps marked No scorecard in Settings › Interview steps (a lunch, a meet and greet, a walk-out) that each person covered in the date range. They stay on the Interview Calendar as the record of who covered them, owe no scorecard, and are in no other figure on the page.',
          'Budget used is the mean weekly hours over the last four weeks divided by a budget. Budgets are defaults, one for individual contributors and one for anyone who owns an open req, until a roster sets them.',
          'Scorecards owed equal interviews sat. Submitted means the same person filed a scorecard for the same candidate and interview step. Latency is the hours from the end of the interview to the scorecard. Interviews recorded by scorecard only are never owed and never chased.',
          'Concentration is the Gini index times 100, per week. 0 means interviews are spread evenly. 100 means one person sits every panel.',
          'Depth is the median word count of free-text answers. Only the count is stored, never the text.',
          'Skew is how far this person\'s yes rate runs above or below the rest of the panel on the same candidates. It shows after five decided scorecards.',
          'Calibration is how often the recommendation matched the final outcome, over candidates who have one.',
          'Active on a kit means a set number of interviews of that interview kit in a set number of days. It is a stand-in for certification, which Greenhouse does not record.',
          'A fragile req is an open req with an interview kit that too few people are active on.',
          'Did not happen is a scheduled interview whose end passed long ago with no completion and no scorecard. Greenhouse has no cancelled state and cannot say who cancelled.',
        ],
        links: [
          { label: 'Counting rules', route: '/settings/counting-rules' },
          { label: 'Held interviews', article: 'held-interviews' },
          { label: 'Interview steps', article: 'interview-steps' },
        ],
      },
      {
        heading: 'Reschedules',
        paragraphs: [
          'An interview is rescheduled when its start moved while booked. It is also rescheduled when it was booked again after Greenhouse cancelled the earlier booking for the same application and interview step.',
          'The rate is moved or rebooked divided by booked, by the week the interview starts. Scheduled by is the Greenhouse organizer.',
          'Moves are tracked since September 10, 2026. Rebookings appear once the sync has checked Greenhouse for cancellations. Whether an interviewer had declined before a move is shown only for moves the sync recorded that way. Otherwise it shows a dash.',
        ],
      },
      {
        heading: 'What to look for',
        bullets: [
          'A top-10% share of half or more. The load rests on a few people. That is a fragility problem more than a load problem.',
          'Slow scorecard latency. The page shows the good and red-flag hours it uses.',
          'Fragile panels: open reqs with an interview kit that too few people are active on.',
        ],
      },
      {
        heading: 'Watch out for',
        paragraphs: [
          'The drawer under the page title lists the caveats for the report you are looking at, such as data that is missing or estimated. Read it before you compare people.',
        ],
        links: [{ label: 'Interview calendar', route: '/diagnose/interview-calendar' }],
      },
    ],
    sources: [
      'components/v2/interviewers/InterviewersTabV2.tsx (interviewerHelp, VIEW_OPTIONS)',
      'components/v2/pageMeta.ts (diagnose:interviewers)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'page-diagnose:sourcers',
    title: 'Sourcers',
    area: 'pages',
    summary: 'Is sourcing adding candidates that progress?',
    route: '/diagnose/sourcers',
    keywords: ['sourcer', 'sourcing', 'sourced adds', 'prospects', 'inbound', 'referrals', 'outreach', 'juicebox', 'sourced hires', 'uncovered reqs', 'sourcer credit'],
    sections: [
      {
        heading: 'What you see',
        paragraphs: [
          "Where each sourcer's time went and whether it paid off. The numbers come from the one footprint Greenhouse keeps of sourcing: the applications credited to a sourcer on a sourcing channel.",
          'The Org view has the totals, the sourcers, and the open reqs that got no sourced add. The Sourcer view has one person\'s weeks, reqs and funnel.',
          'With Juicebox connected, an Outreach view shows outreach by person and by week. Master filters apply to Greenhouse numbers. Juicebox outreach has no role, so role filters do not narrow it.',
        ],
        links: [
          { label: 'Juicebox settings', route: '/settings/integrations/juicebox' },
          { label: 'Sourced, referral and inbound', article: 'sourced-referral-inbound' },
        ],
      },
      {
        heading: 'How the numbers are counted',
        bullets: [
          'Added is an application credited to a sourcer on a sourcing channel, dated by the day it was created in Greenhouse. A credit on a job-board, career-site, agency or internal application is the person who loaded or moved it. That is not sourcing, so it counts as inbound.',
          'Prospect means found and attached to the job before applying. That is the sourcer\'s own pipeline. The rest applied on a sourcing channel and were credited to the sourcer.',
          'Funnel shows, of the people added in the range, how many reached screen, HM screen, onsite, offer and hire by today. A hire counts at every stage. An interview booked for a later date is not a screen yet.',
          'Hired in range counts sourced applications hired in the range, whenever they were added. A sourcer with a hire and no add in the range is listed with 0 added.',
          'Inbound is applicants on the same reqs, added in the same range, that are not sourced, not on a sourcing channel with no credit, and not referrals. It is the comparison that shows whether sourcing beats the inbound flow.',
          'Referrals are their own group, whoever Greenhouse credits.',
          'Sourced, no sourcer credit holds applications on a sourcing channel that name no one in Greenhouse. It is counted as neither sourced nor inbound.',
          'Sourced, no-credit, referrals and inbound add up to every application added.',
          'To screen is the days from the add to the recruiter\'s first screen. Slow here is on the recruiter, not the sourcer.',
          'Screens sat counts screens and interviews held in the range with the sourcer on the panel, each counted once. Whether a scorecard alone counts as held follows Counting rules.',
          'Uncovered means open reqs, after filters, with no sourced add in the range. They may still have inbound applicants, referrals or applications on a sourcing channel that name no one.',
        ],
        links: [
          { label: 'Counting rules', route: '/settings/counting-rules' },
          { label: 'Recruiter credit', article: 'recruiter-credit' },
        ],
      },
      {
        heading: 'Outreach (Juicebox)',
        bullets: [
          'Contacted is the people a Juicebox sequence started for in the week, Monday to Sunday in UTC. It is final once the week ends.',
          'Replied is replies so far from the people put into outreach in those weeks. People still in sequences stay in the base, so recent weeks keep rising. Do not read that as a drop.',
          'Interested and scheduling are replies Juicebox tagged positive, and replies in scheduling, so far. They are shown apart.',
          'Agent-sourced is people a Juicebox sourcing agent put into outreach with no person approving. They count for the owner of the agent\'s project.',
          'Still running is people whose sequence has not finished, so their replies are not in yet.',
          'A Juicebox user is matched to a PlatoVue person by email address, compared in lower case. There is no matching by name. Everyone else shows as not matched, or as no owner recorded.',
        ],
      },
      {
        heading: 'Outreach by company',
        bullets: [
          'The company is the one on each person\'s Juicebox shortlist profile: where they worked when they were shortlisted. Past employers are not in Juicebox\'s data, so someone who left Soylent for Umbrella counts under Umbrella.',
          'Names are shown exactly as Juicebox spells them. "Soylent" and "Soylent Systems" are two lines.',
          'Type in Find companies to add names together. "soylent, hooli" adds every company whose name contains either word, in any case, and lists each name it added. Select the total to see the weekly rows behind it.',
          'Put into outreach counts enrollments. Someone put into two sequences counts twice, as everywhere else on this page.',
          'Share is of everyone put into outreach in the same weeks, under the same Recruiters filter.',
          'People with no Juicebox shortlist profile show as No Juicebox profile, so the companies add up to all outreach.',
          'Company weeks are read on their own after each sync. A week not read yet is left out and the note under the table says so. It is never counted as 0.',
          'Ask PlatoVue and the Claude connector answer from the same numbers. Name the companies in the question, for example "What share of outreach went to Soylent or Hooli?"',
        ],
      },
      {
        heading: 'What to look for',
        bullets: [
          'Yield against inbound on the same reqs. Does sourcing turn more of its adds into hires than the inbound flow does?',
          'Adds still waiting for a recruiter screen.',
          'Open reqs that got no sourced add in the range.',
        ],
      },
      {
        heading: 'Watch out for',
        paragraphs: [
          'The drawer under the page title lists the caveats for the report you are looking at. Greenhouse records only the credit and the channel, so it cannot show sourcing work that never became an application.',
        ],
      },
    ],
    sources: [
      'components/v2/sourcers/SourcersTabV2.tsx (sourcerHelp, VIEW_LABEL)',
      'services/sourcerReportService.ts (INBOUND_DEFINITION, REFERRAL_RULE)',
      'components/v2/sourcers/UncreditedSourcedNotice.tsx (UNCREDITED_LABEL)',
      'components/v2/pageMeta.ts (diagnose:sourcers)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'page-diagnose:interview-calendar',
    title: 'Interview calendar',
    area: 'pages',
    summary: 'What interviews are happening this week?',
    route: '/diagnose/interview-calendar',
    keywords: ['calendar', 'interviews this week', 'office time', 'time zone', 'timezone', 'schedule', 'panel', 'onsite', 'recruiter screen', 'hm screen', 'final', 'did not happen', 'experienced interviewer', 'scorecard overdue', 'week board'],
    sections: [
      {
        heading: 'What you see',
        paragraphs: [
          'Every recruiter screen, HM screen, onsite and final, a week at a time, in your timezone. You see who is interviewed, for which role, by whom, and how practised the panel is.',
          'Your time and Office time switch the clock. Your time shows every interview on your own clock. Office time shows each one at its role\'s office clock, with the zone after the time (9:00 AM PT). An admin can fix an office\'s zone under Settings › Counting rules.',
          'On a phone, the View button beside the week holds Week, Day or List, Your time or Office time, and the search and filters. The line under the week always says how they are set, and the key to the marks sits under the interviews.',
          'A block is one candidate\'s interviews at one stage on one day. A four-slot onsite is one block. So the counts are candidates, not slots.',
        ],
      },
      {
        heading: 'How it is built',
        bullets: [
          'Interviews come from the scheduled interviews in your ATS. With Greenhouse, the sync brings them in. The page keeps only interviews whose names map to a recruiter screen, HM screen, onsite or final. Others are left out, never guessed.',
          'Experienced means a set number of completed interviews with the same name in the year before that interview. The count includes any role and includes recruiter screens. Greenhouse does not record interviewer training.',
          'A booked interview with a scorecard filed against it shows as held. One whose candidate withdrew, was rejected or was hired before the slot says so, with the date.',
          'Owed scorecards on candidates who have since closed are not counted as overdue.',
          'A scorecard filed by an interviewer who was never on a booking shows as recorded by scorecard, not scheduled. It counts as held, dated by the day the card names. An admin can turn this off in Counting rules.',
          'Recruiter and hiring manager are the role\'s owners in the ATS. The master filters narrow the roles. The week, stages, interviewer and search on this page narrow the interviews.',
          'On the week under way, what is over steps back and a line marks now. A busy day shows six blocks per stage, starting just before what is next.',
        ],
        links: [
          { label: 'Counting rules', route: '/settings/counting-rules' },
          { label: 'Interview steps', article: 'interview-steps' },
          { label: 'Held interviews', article: 'held-interviews' },
        ],
      },
      {
        heading: 'What to look for',
        bullets: [
          'A block marked "needs a look" says why under it. The reasons are no experienced interviewer, a declined invite, overdue scorecards, an interview that did not happen, or no interviewer recorded. Open the block to see the whole panel.',
          'The initials on a block are the panel. A "?" is an interviewer with no name recorded.',
          'Each stage row sets this week beside last week and what is booked for next week.',
        ],
      },
      {
        heading: 'Watch out for',
        bullets: [
          'Greenhouse drops cancelled interviews. A booked interview whose end passed long ago with no completion shows as did not happen, meaning cancelled or never marked.',
          'The calendar keeps a limited number of weeks before this one and everything booked ahead. Interview records with no stage are not shown, and the page says how many.',
          'Where an interview\'s year reaches back past the loaded history, a count is a floor. It shows as incomplete, not new.',
        ],
        links: [
          { label: 'Interviewers report', route: '/diagnose/interviewers' },
          { label: 'Data window and freshness', article: 'data-window-and-freshness' },
        ],
      },
    ],
    sources: [
      'components/v2/interview-calendar/InterviewCalendarV2.tsx (calendarHelp)',
      'components/v2/pageMeta.ts (diagnose:interview-calendar)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },
];
