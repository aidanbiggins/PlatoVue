/**
 * Settings articles, one per Settings page an organization can open (the
 * super-admin-only pages are left out). Ids are 'settings-' plus the
 * SettingsSubView id. Descriptions are copied from components/v2/settingsNav.tsx
 * and summaries from components/v2/pageMeta.ts; a drift test compares them.
 *
 * Members open only Data masking, Privacy policy and Connected apps
 * (MEMBER_SETTINGS_IDS). Every other page is admin-only, so those articles
 * carry audience 'admin'.
 */
import type { HelpArticle } from '../types';
import { RECORDING_MATCH_HELP } from '../pageHelp/recordings';

export const SETTINGS_ARTICLES: HelpArticle[] = [
  {
    id: 'settings-data-import',
    title: 'Import recruiting data',
    area: 'settings',
    summary: 'How do I bring in a CSV or Excel export?',
    keywords: ['import', 'upload', 'csv', 'excel', 'xlsx', 'xls', 'file', 'export', 'report builder', 'no api', 'stage history', 'application id', 'replace', 'universal application report', 'sample data', 'demo data', 'load data'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'Bring in a CSV or Excel export, check its mapping, and review what was captured.',
          'Use it for any ATS, Greenhouse included, when an API connection is not possible: if your ATS admin or IT team will not create an API key, report exports give PlatoVue the same jobs and applications.',
          'Find it in Settings under File import (CSV), as Import recruiting data.',
        ],
        links: [{ label: 'Greenhouse settings', article: 'settings-greenhouse-integration' }],
      },
      {
        heading: 'Import a file',
        bullets: [
          'Open Settings, then Import recruiting data.',
          'Choose files, or drag and drop them onto the box. CSV, XLS and XLSX files work.',
          'Send up to four files together: jobs, applications, a stage history (optional) and users (optional). Put "jobs", "applications", "stage history" or "users" in each file name. One applications file on its own also works.',
          'Every applications row needs an Application ID and a Job ID. A file without an Application ID column is refused with a message naming the column to add.',
          'If the organization already has imported data, choose Replace my data (for a full export; anything deleted in the ATS goes away) or Add and update (for a partial one).',
          'Select Import data.',
          'If a column is not recognized, you are asked to map it during the import. If a file may hold personal data, a warning shows first.',
          'Read the import summary when it finishes to see what was captured.',
        ],
        paragraphs: ['The Import guide button on the page lists the columns for each file and the exact export steps for Greenhouse, iCIMS, Lever and other systems.'],
      },
      {
        heading: 'What each file unlocks',
        bullets: [
          'Jobs: open reqs, req age, recruiter and hiring manager workload, Leader View.',
          'Applications: hires, offers and accept rate, time to fill, sources, Starts and the current pipeline.',
          'Stage history: Bottlenecks, Velocity, Quality, Forecasting, On-Track and the Hiring Blueprint, time in each stage and pace alerts. Without it those pages are hidden: current stages alone cannot measure them.',
          'Accept rate needs declined offers: an offer declined date, or a rejection reason that says the candidate declined.',
          'Users: people marked Disabled leave the people lists.',
          'Interviews and scorecards are not read from files yet, so the Interview Calendar, Interviewers, HM friction, Capacity and the hiring runway forecast are hidden for imported data.',
        ],
      },
      {
        heading: 'After the import',
        bullets: [
          'Column mapping lets you change where a column goes.',
          'Stage mapping turns your ATS stages into the funnel stages.',
          'Status mapping tells PlatoVue which statuses mean open or closed.',
        ],
        links: [
          { label: 'Column mapping', article: 'settings-column-mapping' },
          { label: 'Stage mapping', article: 'settings-stage-mapping' },
          { label: 'Status mapping', article: 'settings-status-mapping' },
        ],
      },
      {
        heading: 'Sample data',
        paragraphs: [
          'You can also load a sample workspace built from made-up records. It lets you explore every page before you import your own data.',
          'Only an organization admin can import data. A member sees a view-only notice.',
        ],
        links: [{ label: 'Admins and members', article: 'admins-and-members' }, { label: 'Data truth rules', article: 'data-truth' }],
      },
    ],
    sources: [
      'components/CSVUpload.tsx',
      'components/v2/SettingsTabV2.tsx',
      'components/v2/settingsNav.tsx (description, canOpenSettingsView)',
      'components/v2/pageMeta.ts (settings:data-import)',
      'components/v2/AppLayoutV2.tsx (DATA_IMPORT_PATH is /settings/import, which is not in ROUTE_CONFIG, so no route is set)',
    ],
  },

  {
    id: 'settings-greenhouse-integration',
    title: 'Greenhouse',
    area: 'settings',
    summary: 'Is Greenhouse connected, and is the sync healthy?',
    route: '/settings/integrations/greenhouse',
    keywords: ['greenhouse', 'harvest', 'api key', 'ats', 'sync', 'connect', 'integration', 'oauth', 'client id', 'client secret', 'requisition number', 'field mapping', 'function', 'region', 'level', 'job family', 'interview names', 'candidate names', 'links', 'sync now'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'Connect Greenhouse for a live sync every 10 minutes, see sync status, and set links back to your Greenhouse records.',
        ],
        links: [{ label: 'Data window and freshness', article: 'data-window-and-freshness' }],
      },
      {
        heading: 'Connect Greenhouse',
        bullets: [
          'In Greenhouse, go to Configure, then Dev Center, then API Credential Management. Create new API credentials. Choose Harvest V3 (OAuth) and the partner Custom.',
          'Grant read-only access to the data PlatoVue reads, such as jobs, candidates, applications, users, activity feed, custom fields, sources and offers.',
          'Paste the Client ID and the Client secret into PlatoVue. Greenhouse shows the secret only once. To test the connection again later, paste the secret again.',
          'Optional: enter a Greenhouse user ID. If you leave it blank, PlatoVue uses the built-in integration user, which sees the whole account. A user you enter must be allowed to see private fields, salary and offers.',
          'Select Connect. PlatoVue signs in to Greenhouse, reads one user, checks that offers are visible, reads your setup and starts the first sync.',
        ],
        paragraphs: ['PlatoVue stores the secret encrypted and never shows it again. Only an organization admin can connect.'],
      },
      {
        heading: 'Check the sync',
        paragraphs: [
          'Once connected, the first line shows Connected, when the last sync finished, and that it runs on its own every 10 minutes. It also shows the last error, if there is one.',
          'Select Sync now to pull changes at once. A summary of what PlatoVue found in Greenhouse is listed below it, such as offices, departments, users, open and closed jobs, stages and custom fields.',
          'The first sync backfills everything. Later syncs pull only what changed in Greenhouse since the last completed pass.',
        ],
      },
      {
        heading: 'Settings on this page',
        bullets: [
          'Requisition number: choose which Greenhouse field holds the number your team uses for a req. Applies on the next sync.',
          'Field mapping: tell PlatoVue which Greenhouse field means Function, Level, a second grouping such as job family, and Region, and how each value should read. These drive the matching filters. Level lets hourly, professional and management hiring be compared separately. Office names are used as they are unless you map them onto AMER, EMEA, APAC or LATAM. Applies on the next sync.',
          'Interview names: each interview name resolves to a stage. Auto uses the job stage the step sits in, then the name. Pin a name to set the funnel stage that interview enters candidates into, in every job, then rebuild to apply. Interview counts and hours follow Interview steps instead: there, an Interview steps answer wins over a pin.',
          'Candidate names: a switch to store each candidate\'s name from Greenhouse in the protected name store. Names show only to accounts an admin has granted. It needs the Greenhouse webhook to send candidate_anonymized, delete_candidate and merge_candidates, so a person Greenhouse forgets is forgotten here too.',
          'Greenhouse links: paste any Greenhouse URL from your browser and every link back to Greenhouse uses its host. Greenhouse keeps each customer on one host, and a link to the wrong one fails.',
        ],
        links: [
          { label: 'Interview steps', article: 'settings-interview-steps' },
          { label: 'Organization and access', article: 'settings-org-settings' },
          { label: 'Filters', article: 'filters' },
        ],
      },
    ],
    sources: [
      'components/v2/GreenhouseIntegrationSettings.tsx',
      'components/v2/GreenhouseLinkHostSetting.tsx',
      'components/v2/SettingsTabV2.tsx',
      'components/v2/settingsNav.tsx (description)',
      'components/v2/pageMeta.ts (settings:greenhouse-integration)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-juicebox-integration',
    title: 'Juicebox',
    area: 'settings',
    summary: 'Is Juicebox connected, so outreach shows up?',
    route: '/settings/integrations/juicebox',
    keywords: ['juicebox', 'outreach', 'sourcing', 'sequences', 'replies', 'agents', 'connect', 'integration', 'reconnect', 'disconnect', 'sync now'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: ['Connect your Juicebox account to bring sourcing outreach, replies and agent activity into PlatoVue.'],
        links: [{ label: 'Sourcers report', article: 'page-diagnose:sourcers' }],
      },
      {
        heading: 'Connect Juicebox',
        bullets: [
          'Sign in with a Juicebox admin, or a teammate with Analytics access, on the Business or Enterprise plan.',
          'Select Connect Juicebox and sign in when Juicebox opens.',
          'Juicebox asks for a fresh sign-in every 30 days. PlatoVue shows when the next one is due.',
          'The first sync reads the last 13 weeks. After that, PlatoVue refreshes every six hours.',
        ],
        paragraphs: [
          'PlatoVue reads analytics only: people put into outreach, replies, positive replies, and how much of it sourcing agents did on their own, per recruiter per week. It never sees candidate names or profiles, and it cannot run or change agents.',
          'Only an organization admin can connect. A member sees a note saying so.',
        ],
      },
      {
        heading: 'After it is connected',
        bullets: [
          'The page shows the Juicebox account, when the next sign-in is due, and when the last sync ran. If the last sync stopped before it finished, it says so. Select Sync now to try again.',
          'The last four complete weeks are a check that the sync works. The full outreach views are on the Sourcers page.',
          'A line gives the team\'s totals over those weeks. Select a number to see the weekly rows that add up to it.',
          'A table shows outreach per recruiter over the last weeks. Select a row to see that person\'s weekly rows.',
          'Weeks run Monday to Sunday in UTC. The current week is left out until it ends.',
          'Replies are for the people put into outreach in those weeks, as of the last sync. Recent weeks keep settling while sequences run.',
          'Positive and scheduling are how Juicebox tagged the reply thread. An agent\'s lead counts for the person who approved it or, when no one did, for the owner of the agent\'s project.',
          'Reconnect signs in again. Use another account if the account cannot read analytics.',
          'Disconnect stops syncing and asks Juicebox to revoke its access. The weekly numbers already synced stay. You can connect again any time.',
        ],
      },
      {
        heading: 'Where outreach shows up',
        paragraphs: [
          'Outreach appears as a view on the Sourcers page, with outreach by company under it. A Juicebox user matches a PlatoVue person by email address only.',
          'Outreach by company takes many small reads from Juicebox, which allows about 120 a minute for each person\'s account. Each sync reads it after the weekly numbers, a few weeks at a time, and waits when Juicebox asks it to. While it runs, the person who connected Juicebox may find Juicebox slower to answer elsewhere for a minute or two.',
        ],
        links: [{ label: 'Sourcers', route: '/diagnose/sourcers' }],
      },
    ],
    sources: [
      'components/v2/JuiceboxIntegrationSettings.tsx',
      'components/v2/SettingsTabV2.tsx',
      'components/v2/sourcers/SourcersTabV2.tsx (sourcerHelp)',
      'components/v2/settingsNav.tsx (description)',
      'components/v2/pageMeta.ts (settings:juicebox-integration)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-interview-recordings-integration',
    title: 'Interview recordings',
    area: 'settings',
    summary: 'Is BrightHire or Metaview connected, and how many recordings match a Greenhouse interview?',
    route: '/settings/integrations/interview-recordings',
    keywords: ['brighthire', 'metaview', 'recording', 'recordings', 'recorded', 'calls', 'notetaker', 'connect', 'integration', 'disconnect', 'sync now', 'coverage'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: ['Connect BrightHire or Metaview to confirm which Greenhouse interviews were recorded, and how long they ran.'],
      },
      {
        heading: 'Connect a recording tool',
        bullets: [
          'Choose BrightHire or Metaview, select Connect, and sign in when the tool opens.',
          'PlatoVue sees what the signed-in account can see in the tool. Connect with an admin account there, or the coverage will only be that person\'s calls.',
          'Metaview is in beta: its recordings show here only, until a sync has been checked against a real account.',
          'Only an organization admin can connect.',
        ],
      },
      {
        heading: 'What is stored, and what never is',
        paragraphs: [
          'For each recorded call PlatoVue stores when it started, how long it ran, the stage name, the requisition number, the interviewers (as PlatoVue people), and which Greenhouse interview it matched.',
          'PlatoVue never asks for or stores candidate names, transcripts, notes, summaries or scorecard text, and it never changes anything in the tool.',
        ],
      },
      {
        heading: 'Coverage',
        bullets: [
          `Recordings: ${RECORDING_MATCH_HELP.all}`,
          `Matched to a Greenhouse interview: ${RECORDING_MATCH_HELP.matched}`,
          `No booking: ${RECORDING_MATCH_HELP.noBooking}`,
          `Ambiguous: ${RECORDING_MATCH_HELP.ambiguous}`,
          `No requisition: ${RECORDING_MATCH_HELP.noReq}`,
          'Select a number to see its calls: when, how long, the role, the stage, the interviewers, the match, and a link that opens the call in the tool.',
          'A missing recording does not mean an interview did not happen. Many interviews are not recorded.',
        ],
      },
      {
        heading: 'Sync and disconnect',
        bullets: [
          'PlatoVue syncs every three hours. Select Sync now to sync at once.',
          'Disconnect stops syncing, asks the tool to revoke access, and removes the recordings synced from it. You can connect again any time.',
          'When PlatoVue cannot ask the tool to revoke its access, the Disconnect dialog says so: remove PlatoVue\'s access in the tool as well.',
          'When a new sign-in could not revoke the one before it, the page says so: remove PlatoVue\'s access in the tool you signed in to before.',
        ],
      },
    ],
    sources: [
      'components/v2/InterviewRecordingsSettings.tsx',
      'components/v2/SettingsTabV2.tsx',
      'components/v2/settingsNav.tsx (description)',
      'components/v2/pageMeta.ts (settings:interview-recordings-integration)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-org-structure',
    title: 'Org structure',
    area: 'settings',
    summary: 'Who reports to whom, for the team views?',
    route: '/settings/org-structure',
    keywords: ['org chart', 'reporting tree', 'reporting structure', 'hierarchy', 'workday', 'managers', 'leader view', 'publish', 'hiring manager match', 'upload org structure'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'Upload who reports to whom, verify the hiring-manager matches, and publish the tree for Leader View and team views.',
          "Upload your HR system's reporting export (CSV or Excel). PlatoVue matches each manager to a Greenhouse account and uses the tree for Leader View and team views.",
        ],
        links: [
          { label: 'Pipeline review', route: '/pipeline-review' },
          { label: 'Leader View', route: '/leader' },
        ],
      },
      {
        heading: 'Publish a structure',
        bullets: [
          'Select Upload org structure and choose a CSV or Excel file.',
          'Step 1, Check the import: review the column mapping. Only mapped fields are kept. Reports-to values must point to node IDs, not names. Set the export as-of date.',
          'Step 2, Review account matches: PlatoVue connects matching accounts automatically. Review the exceptions. People with no Greenhouse account can stay unmatched.',
          'Select Review and publish. Confirm the as-of date, read the summary, and tick the box saying you reviewed the file and that it is authorized for this workspace.',
          'Select Publish structure.',
        ],
      },
      {
        heading: 'Good to know',
        bullets: [
          'You can publish with unmatched people. Their reporting relationships stay in the tree. Only verified accounts connect requisitions to the tree.',
          'Each publish creates a new version. Earlier versions are kept.',
          'Chart vacancies are not verified open requisitions.',
          'Unique exact-name accounts are grouped, ignoring trailing labels such as (On Leave) or (C). Work-email matches come first. Duplicate chart names and conflicting emails stay unmatched unless you review them.',
          'Publishing does not change anyone\'s access.',
        ],
      },
      {
        heading: 'Who can use it',
        paragraphs: ['An organization admin publishes the structure. Members see an admin note where the team views need it.'],
        links: [{ label: 'Admins and members', article: 'admins-and-members' }],
      },
    ],
    sources: [
      'components/v2/OrgStructureSettings.tsx',
      'components/v2/settingsNav.tsx (description, ORG_STRUCTURE_ADMIN_NOTE)',
      'components/v2/pageMeta.ts (settings:org-structure)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-column-mapping',
    title: 'Column mapping',
    area: 'settings',
    summary: 'Which export column feeds which field?',
    route: '/settings/column-mapping',
    keywords: ['column mapping', 'columns', 'headers', 'fields', 'alias', 'custom alias', 'csv columns', 'mapping import'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'After a CSV import: match the columns in your export to the fields PlatoVue uses.',
          'It applies to CSV and Excel imports only. A workspace filled by a sync, sample data or an earlier import has no columns to show.',
        ],
        links: [{ label: 'Import recruiting data', article: 'settings-data-import' }],
      },
      {
        heading: 'Change where a column goes',
        bullets: [
          'Open Settings, then Column mapping.',
          'Under Columns from your last import, find the column.',
          'Pick the field it should feed.',
          'Save. Changes apply from the next import.',
        ],
        paragraphs: [
          'Before any import, the page asks you to upload a file first.',
          'Three counts describe your last import file. Auto-matched columns matched a built-in field name, Custom-mapped columns matched one of your custom aliases, and Skipped columns were not imported.',
        ],
      },
      {
        heading: 'Custom aliases',
        paragraphs: [
          'A custom alias is a column name PlatoVue checks before its built-in aliases during an import. Add one when your export always names a column in a way PlatoVue does not know.',
          'Saved aliases show on the page. You can edit or delete them. They apply from the next import.',
        ],
      },
    ],
    sources: [
      'components/v2/ColumnMappingSettingsV2.tsx',
      'components/v2/settingsNav.tsx (description)',
      'components/v2/pageMeta.ts (settings:column-mapping)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-stage-mapping',
    title: 'Stage mapping',
    area: 'settings',
    summary: 'Which ATS stage counts as which funnel stage?',
    route: '/settings/stage-mapping',
    keywords: ['stage mapping', 'stages', 'funnel stages', 'canonical stage', 'map stages', 'screen', 'hm screen', 'onsite', 'offer', 'suggest with ai', 'match by name', 'unmapped stages'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'After a CSV import: translate your ATS stages into a consistent recruiting funnel.',
          'Funnel conversion needs an ATS stage for each of Screen, HM screen, Onsite and Offer. A stage with no mapping leaves its candidates out of stage numbers.',
        ],
        links: [{ label: 'Pass-through rates', article: 'pass-through-rates' }],
      },
      {
        heading: 'Map your stages',
        bullets: [
          'Open Settings, then Stage mapping.',
          'Under ATS stage mappings, pick a funnel stage for each ATS stage. Several ATS stages can map to the same funnel stage.',
          'Match by name replaces every mapping with a keyword guess. There is no AI and no review.',
          'Suggest with AI asks your AI model to propose a mapping for every stage. You review it before it applies. It needs AI turned on and a key.',
          'Save. The metrics recalculate.',
        ],
        paragraphs: [
          'The page counts the ATS stages in your data: every stage a candidate sits in now or an event moves a candidate into or out of. Each one is mapped, unmapped or an outcome, so those three add up to the total.',
          'A stage already named for a funnel stage, like SCREEN, counts as mapped and needs no mapping. A stage that is, or maps to, Rejected or Withdrew counts as an outcome. A saved mapping for a stage no longer in your data is kept but not counted. Select a count to see the candidates sitting in those stages.',
        ],
        links: [
          { label: 'AI assistance', article: 'settings-ai-settings' },
          { label: 'AI keys', article: 'ai-keys' },
        ],
      },
      {
        heading: 'Good to know',
        bullets: [
          'You cannot save until Screen, HM screen, Onsite and Offer each have an ATS stage.',
          'Hired does not need a stage. Hires come from the hire disposition and hire date, like Rejected and Withdrew.',
          'A fold-out at the bottom, Open req status columns, picks which stages show as columns on the Open Req status page. It is one layout for the workspace, across roles and filters. Auto shows mapped stages and stages found in your loaded data; Show keeps a stage visible. Unmapped appears on its own only on Auto, and Hide column keeps it out of the grid without removing candidates. No usage in the loaded history does not prove a stage was never used. Changing columns does not change ATS mappings or whole-role coverage forecasts.',
          'Greenhouse interview steps are mapped on their own page.',
        ],
        links: [
          { label: 'Interview steps', article: 'settings-interview-steps' },
          { label: 'Open req status', route: '/open-req-status' },
        ],
      },
    ],
    sources: [
      'components/v2/StageMappingSettingsV2.tsx',
      'components/v2/OpenReqStageVisibilitySettings.tsx',
      'components/v2/settingsNav.tsx (description)',
      'components/v2/pageMeta.ts (settings:stage-mapping)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-interview-steps',
    title: 'Interview steps',
    area: 'settings',
    summary: 'Which Greenhouse interview step counts as which interview?',
    route: '/settings/interview-steps',
    keywords: ['interview steps', 'interview kit', 'milestone', 'recruiter screen', 'hm screen', 'onsite', 'final', 'ignored', 'needs your answer', 'scorecards', 'step email', 'greenhouse interview', 'no scorecard', 'lunch', 'meet and greet', 'walk-out'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'Choose where each Greenhouse interview step counts: recruiter screen, HM screen, onsite, final, or not at all.',
          'Greenhouse names each interview step. PlatoVue counts every step at one of four milestones: recruiter screen, HM screen, onsite or final. A step you have not answered counts at the stage Greenhouse places it.',
          'Your choice moves interview counts, interview hours and scorecard times. Funnel stage counts stay as Greenhouse records them.',
          'Your answer here wins over a pin for interview counts, interview hours and scorecard times. Which funnel stage an interview enters candidates into is pinned in Settings › Greenhouse › Interview names.',
        ],
        links: [
          { label: 'About interview steps', article: 'interview-steps' },
          { label: 'Greenhouse settings', article: 'settings-greenhouse-integration' },
        ],
      },
      {
        heading: 'Answer a step',
        links: [{ label: 'Ignore or No scorecard', article: 'interview-steps' }],
        bullets: [
          'Open Settings, then Interview steps.',
          'Steps that need an answer sit at the top. These are steps with no clean stage in Greenhouse, such as ones never booked there.',
          'In the Counts as column, pick a milestone, pick another step to count it like, choose Ignore, or go back to Greenhouse\'s stage.',
          'The choice saves at once and the page says what the step now counts as.',
          'Under the choice, turn on No scorecard for a step that is not an interview, such as a lunch or a walk-out. The row then shows a No scorecard badge. A step with no stage needs a milestone first.',
          'Select a row to see the candidates with a scorecard for that step.',
        ],
        paragraphs: [
          'Below, steps are grouped by where they count now: recruiter screen, HM screen, onsite, final, Ignored and Not counted. Each row shows scorecards, bookings and when the step was last seen.',
          'Ignored steps count in no interview number, by your choice. Not counted steps have no stage in Greenhouse and no answer: choose where they count to include them.',
        ],
      },
      {
        heading: 'Email about steps that need an answer',
        paragraphs: [
          'PlatoVue emails each admin when a step needs an answer. Each step is emailed to you once.',
          'Set how often under Email: Immediately, Daily, Weekly or Off. The setting is yours alone. Immediately is the default. Daily and weekly gather new steps into one email.',
        ],
        links: [{ label: 'Emails you may get', article: 'emails-you-may-get' }],
      },
      {
        heading: 'Where it shows',
        links: [
          { label: 'Interviewers', route: '/diagnose/interviewers' },
          { label: 'Interview calendar', route: '/diagnose/interview-calendar' },
        ],
        paragraphs: ['Only an organization admin can open this page and change where a step counts.'],
      },
    ],
    sources: [
      'components/v2/interview-steps/InterviewStepsSettings.tsx',
      'components/v2/interview-steps/InterviewStepEmailSetting.tsx',
      'components/v2/settingsNav.tsx (description)',
      'components/v2/pageMeta.ts (settings:interview-steps)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-status-mapping',
    title: 'Status mapping',
    area: 'settings',
    summary: 'Which ATS status means active, hired or closed?',
    route: '/settings/status-mapping',
    keywords: ['status mapping', 'req status', 'requisition status', 'open', 'closed', 'canonical status', 'auto-suggest', 'ats status'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'After a CSV import: define how your ATS statuses identify active, hired, and closed records.',
          'Requisitions synced from Greenhouse already carry a normalized status, Open or Closed. This table fills in when a CSV import brings its own status labels.',
        ],
        links: [{ label: 'Import recruiting data', article: 'settings-data-import' }],
      },
      {
        heading: 'Map your statuses',
        bullets: [
          'Open Settings, then Status mapping.',
          'Under Requisition status mappings, pick a canonical status for each ATS status value.',
          'Auto-suggest fills the table with a guess you can change.',
          'Save the mappings.',
        ],
        paragraphs: ['Every requisition then counts as open or closed the same way. Until a value is mapped, its requisitions are not counted as open or closed. The page warns you how many values have no mapping.'],
      },
      {
        heading: 'See what is behind it',
        paragraphs: ['The counts on the page open the candidates on the requisitions that carry each status value. They are counted per requisition. The tile counts status values, not candidates.'],
        links: [{ label: 'Every number opens its rows', article: 'every-number-opens-its-rows' }],
      },
    ],
    sources: [
      'components/v2/StatusMappingSettingsV2.tsx',
      'components/v2/settingsNav.tsx (description)',
      'components/v2/pageMeta.ts (settings:status-mapping)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-counting-rules',
    title: 'Counting rules',
    area: 'settings',
    summary: 'How far back do we load, which timezone cuts the week, and what counts as a held interview?',
    route: '/settings/counting-rules',
    keywords: ['counting rules', 'data window', 'timezone', 'time zone', 'office time zone', 'office time', 'weeks', 'scorecard only', 'held interview', 'benchmarks', 'benchmark sharing', 'lookback', 'history', 'how far back'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'The org-wide rules every number follows: the data window, the timezone weeks are cut in, whether a scorecard alone counts as a held interview, and anonymous benchmark sharing.',
          'These apply to everyone in the organization.',
        ],
        links: [
          { label: 'Data window and freshness', article: 'data-window-and-freshness' },
          { label: 'Held interviews', article: 'held-interviews' },
        ],
      },
      {
        heading: 'Data window',
        paragraphs: [
          'The data window sets how far back PlatoVue loads for everyone. The filter bar and every report start at this date. A limited window keeps everyone active inside it and everyone on an open req, with their full event history. Other candidates stay on the server.',
          'Shorter windows load faster; reports that look further back show a gap.',
        ],
        bullets: [
          'The page compares each window: events, candidates, an estimated memory cost, how it fits a phone and a laptop, and which reports it covers. Memory figures estimate the page plus the metrics worker; actual use also depends on the device, the browser and the reports open, and they are not operating-system limits.',
          'A recommended window is marked, and the current one is marked.',
          'Pick one, read what it gives up, and select Apply data window.',
          'It applies on the next load for everyone. Cached data on each device is discarded and reloaded.',
        ],
      },
      {
        heading: 'Weeks and reports, interviews, benchmarks',
        bullets: [
          'Weeks and reports: pick the timezone. Weeks in AI answers and server reports run Monday to Sunday in it. The dashboard itself uses your browser\'s clock. If you set nothing, it reads as UTC.',
          'Office time zones: each office\'s clock, for the Interview Calendar\'s Office time. Greenhouse names an office but not its time zone, so each office starts on the zone its name gives: OR is Pacific, OH is Eastern. Change any that are wrong. An office with no place in its name, such as USA - Remote, uses the company timezone.',
          'Interviews: a switch for counting interviews recorded by scorecard only. Some interviewers run a screen without booking it in Greenhouse, then file the scorecard. When on, that scorecard counts as a held interview, dated by the day the card names, and is marked as recorded by scorecard. When off, only scheduled interviews count. It is on by default.',
          'Benchmarks: a switch to share anonymous benchmarks with other PlatoVue customers. It is off until an admin turns it on. Only aggregates, a median and a count, leave your workspace. Your comparison appears on Overview once enough organizations share and after the next nightly run.',
        ],
        links: [{ label: 'Overview', route: '/diagnose/overview' }],
      },
      {
        heading: 'Who can change what',
        paragraphs: ['Only an organization admin can change these. The timezone and benchmark switch are for organization admins only.'],
        links: [{ label: 'Privacy policy', article: 'settings-privacy' }],
      },
    ],
    sources: [
      'components/v2/CountingRulesSettings.tsx',
      'components/v2/DataWindowSettings.tsx',
      'components/v2/TimezoneSettings.tsx',
      'components/v2/OfficeTimeZoneSettings.tsx',
      'components/v2/ScorecardOnlyInterviewsSetting.tsx',
      'components/v2/settingsNav.tsx (description)',
      'components/v2/pageMeta.ts (settings:counting-rules)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-sla-settings',
    title: 'Response targets',
    area: 'settings',
    summary: 'How long may a step take before it is flagged late?',
    route: '/settings/sla',
    keywords: ['sla', 'response targets', 'response time', 'time limit', 'breach', 'late', 'stage targets', 'owner', 'open req thresholds', 'investigation thresholds', 'no recorded movement', 'stage age'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'Set the response times used to flag delays. These are team expectations, not measured outcomes.',
        ],
      },
      {
        heading: 'Stage targets',
        paragraphs: ['Stage targets say how long a candidate may wait in each stage before it counts as a breach, and who owns the next move.'],
        bullets: [
          'Stage is the internal name that matches your ATS stage, such as SCREEN, HM_SCREEN or ONSITE.',
          'Display name is the label people see.',
          'Time limit is the longest a candidate should spend in the stage, in hours, from 1 to 720.',
          'Owner is who moves candidates through the stage: recruiter, hiring manager or TA ops. Breaches go to this role.',
          'Enabled turns the target on or off.',
          'Add a stage creates a custom target for a stage that is not listed. Reset to defaults puts the standard targets back.',
          'Save when you finish.',
        ],
      },
      {
        heading: 'Open req investigation thresholds',
        paragraphs: [
          'These are separate from response targets. They invite a review. They do not claim someone missed a deadline. They apply to everyone in this workspace.',
        ],
        bullets: [
          'No recorded movement: business days a req may go without movement. Business days are UTC weekdays, with no holidays. It needs supported movement history.',
          'Stage age: how many times the historical median a stage age may reach. It needs every current age and at least 30 completed comparison intervals. A missing or zero baseline never triggers an alert.',
        ],
        links: [{ label: 'Open req status', route: '/open-req-status' }],
      },
    ],
    sources: [
      'components/v2/SlaSettingsTabV2.tsx',
      'components/v2/OpenReqThresholdSettings.tsx',
      'components/v2/SettingsTabV2.tsx',
      'components/v2/settingsNav.tsx (description)',
      'components/v2/pageMeta.ts (settings:sla-settings)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-pipeline-benchmarks',
    title: 'Pipeline targets',
    area: 'settings',
    summary: 'What conversion and volume do we plan with?',
    route: '/settings/pipeline-targets',
    keywords: ['pipeline targets', 'benchmarks', 'pass-through', 'ptr', 'conversion targets', 'time to fill target', 'ttf target', 'minimum pass rate', 'planning assumptions', 'funnel targets'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'Configure planning assumptions and funnel targets, separate from the historical rates measured in your data.',
          'A target is what you plan with. The actual is what your data shows. The page puts them side by side.',
        ],
        links: [{ label: 'Pass-through rates', article: 'pass-through-rates' }],
      },
      {
        heading: 'Set the targets',
        bullets: [
          'Time-to-fill target: the target median days from opening a req to a hire. Next to it, the actual median for the selected period.',
          'Stage pass-through rates: a target and a minimum for each stage. A rate below its minimum raises an alert.',
          'Each stage row also shows the actual pass-through for the selected period: the share of candidates who entered the stage and later reached the next one. Select it to see those candidates.',
          'Reset to defaults puts the standard targets back.',
        ],
      },
      {
        heading: 'Good to know',
        bullets: [
          'If no stage mapping or date shows anyone reaching the next stage, the actual shows no rate and says why. Map the stage in Stage mapping.',
          'The actual follows your master filters and date range.',
        ],
        links: [
          { label: 'Stage mapping', article: 'settings-stage-mapping' },
          { label: 'Filters', article: 'filters' },
        ],
      },
    ],
    sources: [
      'components/v2/PipelineBenchmarksTab.tsx',
      'components/v2/settingsNav.tsx (description)',
      'components/v2/pageMeta.ts (settings:pipeline-benchmarks)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-data-masking',
    title: 'Data masking',
    area: 'settings',
    summary: 'How are names shown on my screen?',
    route: '/settings/data-masking',
    keywords: ['data masking', 'mask', 'pseudonym', 'hide names', 'screen share', 'screenshots', 'demo', 'anonymize', 'privacy'],
    audience: 'everyone',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'Choose how identifying information is displayed while you work or share your screen.',
          'Everyone can use this page, members and admins alike.',
        ],
      },
      {
        heading: 'Turn masking on',
        bullets: [
          'Open Settings, then Data masking.',
          'Switch on Mask personal data.',
          'Names are replaced with pseudonyms on this device.',
        ],
      },
      {
        heading: 'What gets masked',
        bullets: [
          'Recruiter and hiring manager names, and candidate names when your account can view them. For example, Person_04217.',
          'Email addresses.',
          'Identifiers.',
          'Masking is consistent. The same input always becomes the same pseudonym, so you can still follow patterns across the dashboard.',
        ],
      },
      {
        heading: 'When to use it',
        bullets: [
          'Screen sharing or presenting to outside people.',
          'Taking screenshots for documents or reports.',
          'Demos where real employee data should not be visible.',
        ],
        paragraphs: ['This is a display setting for your own screen. It is kept in your browser and does not affect anyone else. It does not change who can see candidate names. An organization admin sets that.'],
        links: [
          { label: 'Organization and access', article: 'settings-org-settings' },
          { label: 'AI privacy', article: 'ai-privacy' },
        ],
      },
    ],
    sources: [
      'components/v2/DataMaskingSettingsV2.tsx',
      'components/v2/settingsNav.tsx (description, MEMBER_SETTINGS_IDS)',
      'components/v2/pageMeta.ts (settings:data-masking)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-privacy',
    title: 'Privacy policy',
    area: 'settings',
    summary: 'How does PlatoVue handle my data?',
    route: '/settings/privacy',
    keywords: ['privacy', 'privacy policy', 'data handling', 'retention', 'candidate names', 'storage', 'delete', 'cookies', 'subprocessors', 'security'],
    audience: 'everyone',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'Understand how PlatoVue handles your data.',
          'Everyone can read it, members and admins alike. The page shows the date it was last updated.',
        ],
      },
      {
        heading: 'What it covers',
        bullets: [
          'What PlatoVue stores: requisitions, candidates and pipeline events from your uploads or ATS sync, kept in your organization\'s database with row-level security.',
          'Candidate names, which sit in a separate encrypted store. Only accounts an admin has granted can see them, and every view of a name is recorded.',
          'Account details, usage counts, and what is kept in your browser.',
          'The services PlatoVue runs on.',
          'The AI features: they are opt-in, you provide your own key, and candidate names are never included in AI requests.',
          'How long data is kept, and what happens when someone is deleted in your ATS or an organization is deleted.',
          'Benchmark sharing and connected apps, if you turn them on.',
        ],
        links: [
          { label: 'AI privacy', article: 'ai-privacy' },
          { label: 'Connected apps', article: 'settings-connected-apps' },
        ],
      },
      {
        heading: 'Related settings',
        links: [
          { label: 'Data masking', article: 'settings-data-masking' },
          { label: 'Counting rules', article: 'settings-counting-rules' },
          { label: 'Organization and access', article: 'settings-org-settings' },
        ],
        paragraphs: ['Read the page itself for the full wording. This article only points you to it.'],
      },
    ],
    sources: [
      'components/v2/PrivacyPolicyTab.tsx',
      'components/v2/settingsNav.tsx (description, MEMBER_SETTINGS_IDS)',
      'components/v2/pageMeta.ts (settings:privacy)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-org-settings',
    title: 'Organization and access',
    area: 'settings',
    summary: 'Who is in this workspace, and what may they see?',
    route: '/settings/org',
    keywords: ['organization', 'workspace', 'members', 'invite', 'invitations', 'roles', 'admin', 'member', 'candidate name access', 'names', 'initials', 'ai connections', 'delete organization', 'danger zone', 'remove member', 'slug', 'access', 'restrict', 'restricted', 'page access', 'hide pages', 'locked filters', 'offer pay', 'salary', 'permissions'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: ['The workspace name, members, invitations, candidate name access, what AI connections see, and the danger zone.'],
        links: [{ label: 'Admins and members', article: 'admins-and-members' }],
      },
      {
        heading: 'Members and invitations',
        bullets: [
          'Workspace shows the organization name (an admin can rename it) and its slug, the short id in links.',
          'Members lists everyone in the workspace with their role and when they joined. Change a role between Admin and Member, or remove a member. You cannot change your own role here.',
          'Invites: type an email address, pick Member or Admin, and select Send invite. For a Member, set "Access when they join" first with Edit: it goes out with the invite, so they never have more access than you chose, not even for a moment.',
          'A pending invite shows when it expires and the access it gives. You can change that access with Edit until they join, copy its link, or cancel it. A cancelled link stops working. You can send a new invite to the same address. Once they join, change their access on their row in Members.',
        ],
      },
      {
        heading: 'What each member can see',
        paragraphs: [
          'Each member has an Access setting. Full access is the default: every page, every filter and offer pay. Admins always have full access.',
          'Choose Restricted to decide three things. Pages they can open: ticked pages appear in their sidebar, page finder and phone menu, and any other page shows "You don\'t have access to this page". A page added to PlatoVue later starts hidden for them. Settings and Help stay open.',
          'Filters fixed for them: they see every page through these filters and cannot remove them, though they can narrow further and pick any date range. "Their own reqs as recruiter" locks the Recruiters filter to their own records, matched on their email. "Their team\'s reqs as hiring manager" locks Hiring managers to them and every manager under them in your published org chart; it follows the chart, so when you publish a new one their view changes with it the next time they open PlatoVue. If no chart is published or they are not in it, they see no reqs rather than everyone. "Use my current filters" copies the filters you have set in the filter bar.',
          'Offer pay: hide base salary, equity and sign-on amounts. Offer counts, dates, outcomes and accept rates stay visible.',
          'The same rules follow a member who connects Claude to PlatoVue. A question that only a closed page answers is refused, and every answer uses their fixed filters. Claude can apply fixed Recruiters, Hiring managers, Function or Cost center filters; if an admin fixed any other filter, Claude refuses rather than show more than the app would. Offer pay never reaches Claude for anyone.',
          'While filters are fixed, pages that show the whole team stay closed whatever is ticked: every Plan page, the Funnel report, and Leader View when hiring managers are fixed. Command Center leaves out its Team capacity panel. If PlatoVue cannot read what a member may see, it shows them an error with a Try again button rather than opening everything.',
          'This shapes what the app shows, not what the database sends. A restricted member\'s browser still receives your organization\'s records, so someone technical could read them. Changes apply the next time they open PlatoVue.',
        ],
      },
      {
        heading: 'Candidate names',
        paragraphs: [
          'Each member has a Candidate names level: Hidden, Initials only or Full names. The default is hidden. Granting names is an admin act.',
          'Under Candidate name access you can read the last 50 entries: every view of a candidate name, and every grant, revoke and change to the name store.',
          'Names also need to be ingested from Greenhouse first. That switch is on the Greenhouse page.',
        ],
        links: [{ label: 'Greenhouse settings', article: 'settings-greenhouse-integration' }],
      },
      {
        heading: 'AI connections and the danger zone',
        bullets: [
          'Show people names to AI connections: when on, assistants connected to PlatoVue see recruiter and hiring manager names instead of Recruiter N and Manager N. Candidate names are never shared.',
          'Danger zone: delete this organization and all of its data. This cannot be undone.',
        ],
        paragraphs: [
          'The data window, timezone, interview counting and benchmark sharing used to live here. They now live under Counting rules.',
          'The privacy policy lists what a deletion does not yet remove.',
        ],
        links: [
          { label: 'Counting rules', route: '/settings/counting-rules' },
          { label: 'Connected apps', article: 'settings-connected-apps' },
          { label: 'Privacy policy', article: 'settings-privacy' },
        ],
      },
    ],
    sources: [
      'components/v2/OrgSettingsTabV2.tsx',
      'components/v2/member-access/MemberAccessEditor.tsx',
      'services/memberAccessService.ts',
      'components/v2/settingsNav.tsx (description, canOpenSettingsView)',
      'components/v2/pageMeta.ts (settings:org-settings)',
      'components/v2/PrivacyPolicyTab.tsx (what deleting an organization leaves)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-ai-settings',
    title: 'AI assistance',
    area: 'settings',
    summary: 'Which AI provider and key does PlatoVue use?',
    route: '/settings/ai',
    keywords: ['ai', 'api key', 'byok', 'provider', 'openai', 'anthropic', 'gemini', 'model', 'quick model', 'deep model', 'redact', 'temperature', 'max tokens', 'share key', 'organization key', 'test key', 'ask platovue'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'Choose a provider, manage credentials, and control when AI features are enabled.',
          'You bring your own key. With AI off, pages answer from built-in logic, with no model involved.',
        ],
        links: [
          { label: 'AI keys', article: 'ai-keys' },
          { label: 'Ask PlatoVue', article: 'ask-platovue' },
        ],
      },
      {
        heading: 'Set it up',
        bullets: [
          'Open Settings, then AI assistance.',
          'Under AI features, tick Use AI features.',
          'Under Provider, pick OpenAI, Anthropic, Google Gemini or an OpenAI-compatible service. A provider you already have a key for is marked.',
          'Paste your API key and select Test. PlatoVue asks the provider for its model list with that key.',
          'Pick a Quick model, for quick takes, follow-ups and chips, and a Deep model, for Deep Dive research. Refresh models checks the provider, and Use suggested fills both. You can also type a custom model id.',
          'For an OpenAI-compatible service, enter its base URL. It must be on the approved host list.',
          'Select Save.',
        ],
      },
      {
        heading: 'Privacy and storage',
        bullets: [
          'Redact personal data before sending to AI. Candidate names never leave the app. Other personal data in the request is redacted when this is on.',
          'Save API key for future sessions. If you leave it off, the key is kept for this browser session only.',
          'When you save a key, choose who can use it: only you, or the entire organization. An organization key is shared with every member.',
          'Advanced: Temperature (lower is more precise, higher is more varied) and Max output tokens (from 256 to 4,096).',
        ],
        links: [{ label: 'AI privacy', article: 'ai-privacy' }],
      },
      {
        heading: 'What AI does',
        bullets: [
          'Summaries: AI-written insights for metrics.',
          'Draft messages: draft emails for outreach.',
          'Ask PlatoVue answers.',
        ],
        paragraphs: ['Stage mapping also offers Suggest with AI once a key is on.'],
        links: [{ label: 'Stage mapping', article: 'settings-stage-mapping' }],
      },
    ],
    sources: [
      'components/v2/AiSettingsTabV2.tsx',
      'types/aiTypes.ts (PROVIDER_LABELS)',
      'components/v2/StageMappingSettingsV2.tsx (Suggest with AI)',
      'components/v2/settingsNav.tsx (description)',
      'components/v2/pageMeta.ts (settings:ai-settings)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-connected-apps',
    title: 'Connected apps',
    area: 'settings',
    summary: 'Which apps may read my numbers?',
    route: '/settings/connected-apps',
    keywords: ['connected apps', 'claude', 'mcp', 'connector', 'claude code', 'server address', 'disconnect', 'revoke', 'activity', 'audit', 'oauth', 'app access'],
    audience: 'everyone',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'Claude and other apps that read your numbers: connect them, see which you have approved, and disconnect them.',
          'Claude gets the numbers your dashboard shows, plus pay bands and offer pay if you may see pay, for the organizations you choose. It never sees candidate names.',
          'Everyone can use this page. The apps listed are the ones you yourself approved.',
        ],
        links: [{ label: 'Connected apps', article: 'connected-apps' }],
      },
      {
        heading: 'Connect Claude',
        bullets: [
          'Copy the server address from the page.',
          'In claude.ai: open Settings, then Connectors. Choose Add custom connector. Paste the server address. Sign in with your PlatoVue login and approve.',
          'In Claude Code: copy the command from the page and run it. Then type /mcp in Claude Code and choose platovue to sign in.',
        ],
      },
      {
        heading: 'Manage your apps',
        bullets: [
          'Your connected apps lists the apps you approved.',
          'Select Disconnect on a row to end that app\'s access at once.',
          'Organization admins also see Activity: the last 50 requests from connected apps in the organization. PlatoVue logs who asked which tool and when. It never stores the question or the answer.',
        ],
        links: [
          { label: 'AI privacy', article: 'ai-privacy' },
          { label: 'Organization and access', article: 'settings-org-settings' },
        ],
      },
    ],
    sources: [
      'components/v2/ConnectedAppsSettings.tsx (MCP_SERVER_URL, CLAUDE_CODE_COMMAND)',
      'components/v2/settingsNav.tsx (description, MEMBER_SETTINGS_IDS)',
      'components/v2/pageMeta.ts (settings:connected-apps)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-weekly-email',
    title: 'Weekly email',
    area: 'settings',
    summary: 'Do I get the Monday email?',
    route: '/settings/weekly-email',
    keywords: ['weekly email', 'monday email', 'digest', 'email', 'unsubscribe', 'turn off', 'notifications', 'streak'],
    audience: 'everyone',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'Turn your Monday email on or off: the roles that need you, your actions and what changed last week.',
          'The email is on unless you turn it off. Your choice is yours alone, for this organization only. A member of two organizations sets each one.',
        ],
      },
      {
        heading: 'What the email says',
        bullets: [
          'Roles that need you: the roles Open Req Status flags for attention, the same list as the phone\'s Today, with why each is on it.',
          'Your actions: your open actions from Command Center, each with one link.',
          'A streak line once you clear your actions 2 weeks in a row: a week counts when every action that email sent was marked done or left the list by the next Monday. A week with no actions neither adds nor breaks it.',
          'What changed last week: lines from the Weekly hiring update.',
          'It names roles and the people you already see in PlatoVue. It never carries candidate names.',
        ],
      },
      {
        heading: 'When it comes, and how to stop it',
        bullets: [
          'Every Monday from 07:00 in your organization\'s timezone (Settings › Counting rules). Weeks run Monday to Sunday.',
          'Every email has a "Turn off this email" link at the bottom. It works without signing in. Your mail app\'s Unsubscribe button does the same.',
          'Turn it back on here at any time.',
        ],
        links: [{ label: 'Privacy policy', article: 'settings-privacy' }],
      },
    ],
    sources: [
      'components/v2/WeeklyEmailSetting.tsx',
      'services/weeklyDigestPrefs.ts',
      'supabase/functions/weekly-digest/compose.ts (sections, streakLine, sendDue)',
      'components/v2/settingsNav.tsx (description, MEMBER_SETTINGS_IDS)',
      'components/v2/pageMeta.ts (settings:weekly-email)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },

  {
    id: 'settings-pilot-analytics',
    title: 'Usage analytics',
    area: 'settings',
    summary: 'Who is using PlatoVue, and how often?',
    route: '/settings/pilot-analytics',
    keywords: ['usage', 'analytics', 'adoption', 'sign-ins', 'screens viewed', 'member activity', 'planning sessions', 'pilot', 'active planners', 'who is using'],
    audience: 'admin',
    sections: [
      {
        heading: 'What this page is for',
        paragraphs: [
          'Who signs in, which pages they use, and what they changed: product usage and pilot activity for your organization.',
          'It is product usage, not recruiting data. There are no candidates behind these numbers.',
        ],
      },
      {
        heading: 'What you see',
        bullets: [
          'Who is using PlatoVue: sign-ins and screens viewed per person over a recent window.',
          'Member activity: what each member did, newest first. Filter by person and by kind of activity, such as sign-ins, screens viewed, questions asked in Ask PlatoVue, drill-downs and errors.',
          'Capacity planning: planning sessions, average session length, active planners and follow-through updates.',
          'Decision metrics: the rebalance decisions made in capacity planning sessions. Avg spread improvement is the load balance improvement they made.',
          'Adoption: who has started capacity planning. Unique planning sessions are distinct browser sessions.',
        ],
        paragraphs: ['If nobody has started a capacity planning session yet, the page says so and links to capacity planning. Usage is recorded from the next visit onward.'],
        links: [{ label: 'Capacity', route: '/plan/capacity' }],
      },
      {
        heading: 'Who can open it',
        paragraphs: ['Only organization admins. A member who opens the address sees an Admin access required message.'],
        links: [{ label: 'Admins and members', article: 'admins-and-members' }],
      },
    ],
    sources: [
      'components/v2/PilotAnalyticsV2.tsx',
      'components/v2/UsageSection.tsx',
      'components/v2/settingsNav.tsx (description)',
      'components/v2/pageMeta.ts (settings:pilot-analytics)',
      'routes/routes.tsx (ROUTE_CONFIG)',
    ],
  },
];
