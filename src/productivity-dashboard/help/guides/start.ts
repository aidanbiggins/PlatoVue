/**
 * Getting started: what PlatoVue is for, who can do what, how to find a page,
 * the filter bar, drill-downs, data freshness, sharing and the emails it sends.
 * Every claim was checked against the code listed in each article's `sources`.
 */
import type { HelpArticle } from '../types';

export const START_ARTICLES: HelpArticle[] = [
  {
    id: 'getting-started',
    title: 'Getting started with PlatoVue',
    area: 'start',
    summary: 'What is PlatoVue for, and how do I get my hiring data into it?',
    keywords: ['start', 'begin', 'setup', 'set up', 'onboarding', 'first time', 'new', 'connect', 'import', 'upload', 'csv', 'excel', 'greenhouse', 'ats', 'sync', 'overview'],
    sections: [
      {
        heading: 'What PlatoVue is for',
        paragraphs: [
          'PlatoVue shows how hiring is going. It reads your recruiting data and answers plain questions. What needs attention this week? Is hiring on pace? Which role needs what next? Who is waiting on a hiring manager?',
          'Every page is built around one question. You can see the question in the sidebar, in a tooltip, in the page finder, and at the top of the page\'s ? help.',
        ],
        links: [
          { label: 'Command Center', route: '/command-center' },
          { label: 'Open req status', route: '/open-req-status' },
          { label: 'Finding your way around', article: 'finding-your-way' },
        ],
      },
      {
        heading: 'Connect Greenhouse',
        paragraphs: [
          'If you use Greenhouse, an organization admin connects it in Settings › Greenhouse. You paste a Harvest v3 (OAuth) credential. PlatoVue tests it, finds your Greenhouse setup, and starts the first sync.',
          'In Greenhouse, you make the credential under Configure › Dev Center › API Credential Management. Choose Harvest V3 (OAuth) and the partner Custom.',
          'After that, PlatoVue syncs on its own every 10 minutes. You do not need to do anything to keep the numbers current.',
          'If the workspace is showing example data, connecting removes it first, so every number is your own. Data you imported from a file is never removed this way: clear it yourself in Settings first.',
        ],
        bullets: [
          'The Greenhouse page also shows the sync status and has a Sync now button.',
          'Only admins can connect Greenhouse. Members see the data once it is in.',
        ],
        links: [{ label: 'Greenhouse settings', route: '/settings/integrations/greenhouse' }],
      },
      {
        heading: 'Or import a file',
        paragraphs: [
          'If an API connection is not possible, with Greenhouse or any other ATS, an admin can bring in CSV or Excel report exports in Settings › File import (CSV) › Import recruiting data. The Import guide there lists the exact reports and columns.',
          'After an import, three mapping pages help PlatoVue read your file. Column mapping matches your columns to PlatoVue fields. Stage mapping turns your stage names into one standard funnel. Status mapping says which statuses mean active, hired or closed.',
        ],
        links: [
          { label: 'Column mapping', route: '/settings/column-mapping' },
          { label: 'Stage mapping', route: '/settings/stage-mapping' },
          { label: 'Status mapping', route: '/settings/status-mapping' },
        ],
      },
      {
        heading: 'What to do next',
        bullets: [
          'Open the Command Center and press ? beside its title: "On this page" lists what the page holds.',
          'Set the date range and filters at the top of the page.',
          'Tap or click any number to see the records behind it.',
        ],
        links: [
          { label: 'Filters', article: 'filters' },
          { label: 'Every number opens its rows', article: 'every-number-opens-its-rows' },
        ],
      },
    ],
    sources: [
      'components/v2/GreenhouseIntegrationSettings.tsx (Harvest connection, "every 10 minutes", Sync now, Dev Center hint)',
      'components/v2/settingsNav.tsx (SETTINGS_GROUPS: data-import, greenhouse-integration, mapping pages)',
      'components/v2/pageMeta.ts (PAGE_META questions)',
      'components/v2/commandCenterSections.tsx',
      'components/v2/firstRunScreen.ts',
    ],
  },

  {
    id: 'admins-and-members',
    title: 'Admins, members and invitations',
    area: 'start',
    summary: 'What can an admin do that a member cannot, and how do I invite someone?',
    keywords: ['admin', 'administrator', 'member', 'role', 'permissions', 'access', 'invite', 'invitation', 'add user', 'team', 'remove', 'candidate names', 'names', 'initials', 'who can see'],
    sections: [
      {
        heading: 'Two roles',
        paragraphs: [
          'Everyone in a workspace is either an admin or a member. Members use PlatoVue. Admins also set it up.',
        ],
        bullets: [
          'Members can open the report pages, filters, drill-downs and Ask PlatoVue.',
          'In Settings, members see only Data masking, Privacy policy and Connected apps.',
          'Admins see all of Settings: data sources, mapping, counting rules, AI assistance, the workspace and more.',
        ],
        links: [
          { label: 'Data masking', route: '/settings/data-masking' },
          { label: 'Connected apps', route: '/settings/connected-apps' },
        ],
      },
      {
        heading: 'Invite someone',
        paragraphs: [
          'An admin opens Settings › Organization and access. Under Invites, type the person\'s email, pick Admin or Member, and send the invite.',
          'Each invite has a link. Use Copy link and send it to the person. The link expires after 7 days. You can cancel an invite before then.',
          'The person opens the link, signs in or creates an account for the invited email, and joins the workspace.',
        ],
        links: [{ label: 'Organization and access', route: '/settings/org' }],
      },
      {
        heading: 'Manage your team',
        bullets: [
          'Change a member\'s role between Admin and Member from the Members list.',
          'Remove a member from the same list. PlatoVue asks you to confirm.',
          'Rename the workspace at the top of the page.',
        ],
      },
      {
        heading: 'Candidate name access',
        paragraphs: [
          'Candidate names are hidden by default. An admin chooses a level for each member: Hidden, Initials only, or Full names.',
          'The page keeps a log of every view of a candidate name and every grant, revoke and change.',
          'Separately, the Data masking setting hides names on your own screen. It is for screen sharing. It does not change who may see names.',
        ],
        links: [{ label: 'Data masking', route: '/settings/data-masking' }],
      },
    ],
    sources: [
      'components/v2/settingsNav.tsx (MEMBER_SETTINGS_IDS, settingsGroupsFor)',
      'components/v2/OrgSettingsTabV2.tsx (Invites form, Admin/Member select, Remove, NAME_LEVEL_OPTIONS, Candidate name access log)',
      'services/organizationService.ts:createInvite (7 day expiry)',
      'components/InviteAcceptPage.tsx (invited email fixed, sign in or create account)',
      'components/v2/DataMaskingSettingsV2.tsx',
    ],
    audience: 'everyone',
  },

  {
    id: 'finding-your-way',
    title: 'Finding your way around',
    area: 'start',
    summary: 'How do I find the page that answers my question?',
    keywords: ['navigation', 'sidebar', 'menu', 'find', 'search', 'page finder', 'command k', 'cmd k', 'ctrl k', 'shortcut', 'keyboard', 'mobile', 'phone', 'bottom bar', 'related', 'customize', 'rearrange', 'where is'],
    sections: [
      {
        heading: 'The sidebar',
        paragraphs: [
          'The sidebar is on the left. It has these parts, top to bottom:',
        ],
        bullets: [
          'Command Center and Ask PlatoVue. Command Center is the home page.',
          'Roles. Open req status, Interview calendar and Leader View.',
          'Results. Overview, Offers and Source mix.',
          'People. Recruiter (with Productivity and Character sheets as views), Hiring managers (with HM friction as a view), Interviewers and Sourcers.',
          'Process. Bottlenecks, with Velocity and Quality as views.',
          'Plan (beta). Hiring blueprint, Capacity (with suggested req moves), Forecasting, Scenarios and more.',
          'At the bottom: sync status and data totals, Data health, Settings, Help and your account menu.',
        ],
        links: [
          { label: 'Command Center', route: '/command-center' },
          { label: 'Plan', route: '/plan/capacity' },
          { label: 'Data health', route: '/diagnose/data-health' },
        ],
      },
      {
        heading: 'One question per page',
        paragraphs: [
          'Every page answers one plain question. Hover a page name in the sidebar to read it. The same question shows in the page finder and at the top of the page\'s ? help.',
          'The ⋯ menu beside each page title lists neighbouring pages under Related pages. If you are on the wrong page, look there first.',
          'Some pages hold more than one view, with a switch at the top: Recruiter, Productivity and Character sheets; Bottlenecks, Velocity and Quality; Hiring managers and HM friction. Each view keeps its own address, so old links still open it.',
          'You can rearrange the sidebar with Customize navigation. Your arrangement follows you to your other devices.',
        ],
      },
      {
        heading: 'The page finder',
        paragraphs: [
          'Press ⌘K (Mac) or Ctrl+K anywhere. You can also click "Find…" at the top of the sidebar.',
          'Type a page name, a question, a setting, a role title or req number, or the name of a recruiter, hiring manager, department or team. Use the arrow keys to move through results and Enter to open one. Esc closes it.',
          'The finder also lists the keyboard shortcuts. ⌘B or Ctrl+B folds the sidebar.',
        ],
      },
      {
        heading: 'On the Command Center',
        paragraphs: [
          'Press ? beside the Command Center title. Its "On this page" lists the page\'s sections in reading order, one line each: Hires, Offers out, Starts, Outlook, Actions, Bottlenecks and risks, Health, Pipeline funnel and Team capacity. Click a name to jump to that section.',
          'On a phone the same list is in the ? help, and each section on the page is a folded line with a one-line summary, in the same order.',
        ],
      },
      {
        heading: 'On a phone',
        paragraphs: [
          'A bar at the bottom has five tabs: Home, Reports, Plan, Ask and More. Reports holds the pages from Roles, Results, People and Process, with Data health at the end. A search icon in the top bar opens the page finder. The lightbulb icon beside it, Explain this page, shows on pages that have something to explain: it opens a drawer about the page you are on.',
          'Each page leads with a ? for help and a ⋯ menu. The ⋯ holds the page\'s occasional tools (Generate brief on the Command Center, exports, Copy link) and the related pages. Where a list has view options, one View button holds them, and a line under it says how the list is set.',
        ],
      },
    ],
    sources: [
      'components/v2/AppSidebar.tsx (NAV_CATALOG, NAV_GROUPS, "Find…", "Customize navigation")',
      'components/v2/pageMeta.ts (PAGE_META, RELATED_PAGES)',
      'components/v2/PageFinder.tsx',
      'components/v2/keyboardShortcuts.ts (KEYBOARD_SHORTCUTS)',
      'components/v2/commandCenterSections.tsx (COMMAND_CENTER_SECTIONS)',
      'components/v2/MobileNavV2.tsx (bottom tabs)',
      'components/v2/SoWhatButton.tsx (phone placement)',
      'components/v2/common/RelatedPages.tsx',
    ],
  },

  {
    id: 'filters',
    title: 'Filters and date range',
    area: 'start',
    summary: 'How do I narrow the numbers to one team, recruiter, source or time period?',
    keywords: ['filter', 'filters', 'date range', 'dates', 'period', 'recruiter', 'hiring manager', 'business unit', 'source', 'channel', 'function', 'region', 'level', 'cost center', 'job family', 'clear', 'reset', 'share link', 'url', 'shareable', 'master filter', 'last week', 'ytd'],
    sections: [
      {
        heading: 'One filter bar for the whole app',
        paragraphs: [
          'The filter bar at the top of a page sets the date range and the groups you want to look at. Pages follow it. Pages do not add their own recruiter, hiring manager or business unit pickers.',
        ],
        bullets: [
          'Date presets: This week, Last week, 30d, 60d, 90d, 6mo, YTD and All. You can also type a start and end date.',
          'Filters: Recruiters, Function, Business unit, Source, Cost center, Job family, Level, Region and Hiring managers.',
          'Each list shows counts, so you can see how much each choice keeps.',
          'Clear all turns every filter off. On a phone the bar opens as a sheet with a Reset button.',
        ],
      },
      {
        heading: 'Pages that set their own dates',
        paragraphs: [
          'A few pages set their own window, such as the Interview calendar, Open req status and Leader View. The date chip says "set on this page" so you do not assume the master range applies.',
        ],
      },
      {
        heading: 'The Source filter',
        paragraphs: [
          'Source is about the candidate, not the role. It is the channel each person came through, such as sourced, referral, job board or career site. Its counts are candidates, while the other lists count requisitions.',
        ],
        links: [{ label: 'Source mix', route: '/diagnose/sources' }],
      },
      {
        heading: 'Share what you are looking at',
        paragraphs: [
          'The page address follows your filters. Change a filter and the address changes with it. Copy the address and send it. The person who opens it sees the same date range and filters.',
          'This only works for people who have a PlatoVue login for the workspace. For people without one, see Sharing.',
        ],
        links: [{ label: 'Sharing', article: 'sharing' }],
      },
    ],
    sources: [
      'components/common/FilterBar.tsx (datePresets, filter labels, "Clear all", Reset, "set on this page")',
      'components/common/WorkspaceFilterBar.tsx',
      'utils/urlState.ts (PARAM_MAP, filtersToSearchParams, searchParamsToFilters)',
      'components/v2/AppLayoutV2.tsx (filters read from the URL on load; URL follows state.filters)',
      'CLAUDE.md "Master filters only" rule (feedback_master_filters_only)',
    ],
  },

  {
    id: 'every-number-opens-its-rows',
    title: 'Every number opens its rows',
    area: 'start',
    summary: 'How do I see which people or records are behind a number?',
    keywords: ['drill down', 'drill-down', 'evidence', 'drawer', 'rows', 'records', 'click', 'behind the number', 'where does this number come from', 'candidates list', 'proof', 'greenhouse link', 'audit'],
    sections: [
      {
        heading: 'Click the number',
        paragraphs: [
          'Click a tile, a table row, a heatmap cell, a chart bar or a line in a list. A drawer opens with the rows that were counted. It is the same drawer everywhere.',
          'The count on the screen and the rows in the drawer come from the same rule. Nothing in the drawer is re-worked or guessed.',
        ],
      },
      {
        heading: 'What the drawer shows',
        bullets: [
          'The candidate, linked to their record in your ATS when both ids are known.',
          'The date that put the row in the count.',
          'The requisition, linked to its Greenhouse job when it came from Greenhouse, plus a link to the role page.',
          'The stage and the ATS\'s reason, or the recruiter and hiring manager, depending on the number.',
          'Sections named as the page names them. A section\'s row count is the number on the screen.',
        ],
      },
      {
        heading: 'When there are no rows',
        paragraphs: [
          'A few numbers have no rows behind them. Those elements say why, in a short note, instead of opening a drawer.',
        ],
      },
      {
        heading: 'Names in the drawer',
        paragraphs: [
          'Candidate names follow your access level and the Data masking setting.',
        ],
        links: [{ label: 'Admins, members and invitations', article: 'admins-and-members' }],
      },
    ],
    sources: [
      'components/v2/evidence/EvidenceDrawer.tsx (header comment, EVIDENCE_PAGE_SIZE, GreenhouseReqLink, role page link)',
      'components/v2/evidence/EvidenceProvider.tsx',
      'docs/evidence-drill-down.md',
      'CLAUDE.md "Every number opens its rows" rule',
      'components/v2/OrgSettingsTabV2.tsx (noEvidence note on the audit table)',
    ],
  },

  {
    id: 'data-window-and-freshness',
    title: 'Data window and freshness',
    area: 'start',
    summary: 'How current is my data, and how far back does PlatoVue load?',
    keywords: ['up to date', 'fresh', 'freshness', 'stale', 'sync', 'sync status', 'refresh', 'reload', 'data through', 'row totals', 'data window', 'how far back', 'history', 'counting rules', 'timezone', 'week', 'old data', 'missing data'],
    sections: [
      {
        heading: 'The sidebar footer',
        paragraphs: [
          'At the bottom of the sidebar, a status line tells you where the numbers stand. With Greenhouse connected you may see:',
        ],
        bullets: [
          '"Up to date" with a time. The numbers on screen match the server.',
          '"Checking for updates…" while PlatoVue looks.',
          '"Syncing Greenhouse" with the part it is pulling and a running row count.',
          '"New Greenhouse data · refresh". Click it to load the new data.',
          '"Greenhouse sync incomplete". Open Settings › Greenhouse to check.',
        ],
      },
      {
        heading: 'Row totals',
        paragraphs: [
          'Under the status line, a button shows how many reqs and candidates are loaded, and "Data through" the date of the latest activity in them. If that date is more than 7 days old, the line turns amber and says "refresh recommended".',
          'Click it to reload the latest Greenhouse data. If you use file imports instead, it takes you to the import page.',
        ],
      },
      {
        heading: 'The data window',
        paragraphs: [
          'An admin can limit how far back PlatoVue loads for everyone. Large workspaces can be heavy for a phone or an older laptop. The choices are Everything, 2 years, 18 months, 13 months and 6 months.',
          'The page shows what each choice keeps, how much memory it needs, and which reports it leaves complete. A window keeps everyone active inside it and everyone on an open requisition.',
          'When a window is set, the sidebar shows "Since" and the date, marked as the admin data window. The filter bar and every report start at that date.',
        ],
        links: [{ label: 'Counting rules', route: '/settings/counting-rules' }],
      },
      {
        heading: 'Other counting rules',
        bullets: [
          'Weeks and reports. The timezone that dates AI answers and server reports.',
          'Interviews. Whether a scorecard on its own counts as a held interview.',
        ],
      },
    ],
    sources: [
      'components/v2/SyncStatusStrip.tsx (status lines)',
      'components/v2/AppSidebar.tsx (data-stats button, STALE_THRESHOLD_DAYS = 7, "admin data window")',
      'components/v2/DataWindowSettings.tsx',
      'services/dataWindowService.ts:DATA_WINDOW_OPTIONS',
      'components/v2/CountingRulesSettings.tsx (section titles and descriptions)',
    ],
  },

  {
    id: 'sharing',
    title: 'Sharing with people who have no login',
    area: 'start',
    summary: 'How do I send a report to someone who does not use PlatoVue?',
    keywords: ['share', 'sharing', 'send a link', 'link', 'leader view', 'login-free', 'no login', 'public link', 'snapshot', 'live', 'revoke', 'expire', 'weekly hiring update', 'funnel report', 'executive', 'boss', 'vp', 'pdf'],
    sections: [
      {
        heading: 'Send a link',
        paragraphs: [
          'Some pages have a Send a link button: Leader View, the Funnel report and the weekly hiring update in the Command Center. It makes a link that anyone can open. They need no PlatoVue login.',
          'On a phone, Leader View keeps Send a link in the ⋯ menu at the top of the page; on the Funnel report it stays beside the page title.',
          'You pick how long the link works: 7, 30 or 90 days. The default is 30 days.',
        ],
        links: [
          { label: 'Leader View', route: '/leader' },
          { label: 'Funnel report', route: '/pipeline-review' },
        ],
      },
      {
        heading: 'Snapshot or live (Leader View)',
        bullets: [
          'Snapshot. The page as it is right now. It never changes.',
          'Live. A dated copy of the same scope, and the reader sees when its numbers were built. It needs a leader or chosen hiring managers. A whole workspace can only be shared as a snapshot.',
        ],
      },
      {
        heading: 'What the person can see',
        paragraphs: [
          'The link opens a report page. It shows numbers, role titles, and hiring manager and recruiter names. Candidate names and ids never travel.',
          'If your Data masking switch is on when you create a Leader View link, people\'s names in the link are pseudonyms too.',
        ],
        links: [{ label: 'Data masking', route: '/settings/data-masking' }],
      },
      {
        heading: 'Take a link back',
        paragraphs: [
          'The Send a link window lists the links you made. Each one shows when it expires. Choose Revoke to stop it right away. An expired or revoked link shows a plain "not found" message.',
        ],
      },
    ],
    sources: [
      'components/v2/exec-brief/ShareReportButton.tsx (Send a link, expiry, Revoke, Copy)',
      'components/v2/leader/LeaderViewV2.tsx (modes snapshot/live, description text, liveShareAllowed)',
      'components/v2/pipeline-review/PipelineReviewV2.tsx (share description)',
      'components/v2/exec-brief/WeeklyHiringUpdate.tsx',
      'shared/leaderSharePayload.ts:SHARE_EXPIRY_DAYS, DEFAULT_SHARE_EXPIRY_DAYS',
      'supabase/functions/report-share/index.ts (revoked and expired are one message)',
    ],
  },

  {
    id: 'emails-you-may-get',
    title: 'Emails you may get from PlatoVue',
    area: 'start',
    summary: 'What emails does PlatoVue send, and how do I change how often?',
    keywords: ['email', 'emails', 'notification', 'notify', 'invite email', 'sign-in link', 'interview steps', 'pacing', 'immediately', 'daily', 'weekly', 'off', 'unsubscribe', 'turn off emails'],
    sections: [
      {
        heading: 'Sign-in and invitation emails',
        paragraphs: [
          'When you open an invitation link, you can ask for an emailed sign-in link instead of using a password or Google. The email goes to the invited address.',
          'Invitations themselves are links that an admin copies and sends. Settings › Organization and access has the Copy link button.',
        ],
        links: [{ label: 'Admins, members and invitations', article: 'admins-and-members' }],
      },
      {
        heading: 'Interview steps email (admins)',
        paragraphs: [
          'Greenhouse interview steps that PlatoVue cannot place need an answer from an admin. The question shows in the app. PlatoVue also emails each admin.',
          'You choose how often, for yourself only, in Settings › Interview steps under Email:',
        ],
        bullets: [
          'Immediately. An email as soon as a step needs your answer. This is the default.',
          'Daily. At most one email a day.',
          'Weekly. At most one email a week.',
          'Off. No emails. The question still shows in the app.',
        ],
        links: [
          { label: 'Interview steps settings', route: '/settings/interview-steps' },
          { label: 'Interview steps', article: 'interview-steps' },
        ],
      },
      {
        heading: 'What those emails hold',
        paragraphs: [
          'Each step is emailed to you once. Daily and weekly gather new steps into a single email. The email holds step names and counts. It holds no candidate data.',
        ],
      },
    ],
    sources: [
      'components/InviteAcceptPage.tsx (emailSignInLink)',
      'components/v2/OrgSettingsTabV2.tsx (Copy link)',
      'components/v2/interview-steps/InterviewStepEmailSetting.tsx (OPTIONS, SAVED, hint text)',
      'services/interviewStepEmailPrefs.ts:DEFAULT_INTERVIEW_STEP_PACING',
      'docs/interview-steps-2026-10-11.md (S5: step names and counts only)',
    ],
    audience: 'everyone',
  },
];
