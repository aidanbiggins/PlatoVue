/**
 * One plain question per page: what the page answers. Keyed by the nav id the
 * sidebar uses (`group:<id>`, `tab:<id>`, `diagnose:<id>`, `plan:<id>`) and,
 * for Settings, `settings:<id>`.
 *
 * Read by the sidebar (row tooltips, the collapsed rail, the phone's More
 * sheet), the page finder (Cmd/Ctrl+K), the phone's report strip and each
 * page's own help: SubViewHeader's help drawer opens with the page's question
 * (navId), so a page is described the same way everywhere.
 */

export interface PageMeta {
  /** The question the page answers, one line, in plain words. */
  question: string;
}

export const PAGE_META: Record<string, PageMeta> = {
  // Top level
  'group:command-center': { question: 'What needs attention this week, and is hiring on pace?' },
  'tab:open-req-status': { question: 'Which role needs what next?' },
  'tab:leader-view': { question: 'How is hiring for my teams, in six numbers?' },
  'tab:ask-platovue': { question: 'Ask a question about your data' },
  'group:plan': { question: 'Can we hit our hiring targets with the team we have?' },
  'tab:settings': { question: 'Set up data sources, mapping, rules, privacy and your workspace' },
  'tab:help': { question: 'How do I use PlatoVue, and how is each number counted?' },
  // Reached by link or role, not in the arrangeable catalog
  'tab:pipeline-review': { question: 'How does the funnel look for each group of roles?' },
  'tab:benchmarks': { question: "How do organizations' numbers compare, side by side?" },
  'tab:organizations': { question: 'Which companies use PlatoVue, and what has each connected?' },
  // The page of one thing, reached by clicking its name (no sidebar entry, no page grant of its own)
  'entity:hiring-manager': { question: 'What is waiting on this hiring manager, and how are their roles going?' },
  'entity:candidate': { question: 'Where does this candidate stand, and what happens next?' },
  'entity:role': { question: 'Is this role on track, and what needs to move?' },

  // Command Center reports
  'diagnose:overview': { question: 'What did we produce this period, and who produced it?' },
  'diagnose:recruiter': { question: "How is each recruiter's pipeline and outcome?" },
  'diagnose:activity': { question: 'What did each person do this week against their goals?' },
  'diagnose:hiring-managers': { question: 'Who is waiting on which hiring manager?' },
  'diagnose:hm-friction': { question: 'How long do hiring managers take, and what does it cost?' },
  'diagnose:interviewers': { question: 'Who is carrying the interview load, and who owes scorecards?' },
  'diagnose:sourcers': { question: 'Is sourcing adding candidates that progress?' },
  'diagnose:character-sheets': { question: 'What is each recruiter strongest at?' },
  'diagnose:bottlenecks': { question: 'Where do candidates wait past target, and who owns it?' },
  'diagnose:velocity': { question: 'Does moving faster change the outcome?' },
  'diagnose:quality': { question: 'Where do we lose candidates late, and why?' },
  'diagnose:offers': { question: 'Which offers are still out, and who accepted or declined?' },
  'diagnose:source-mix': { question: 'Which channels produce hires?' },
  'diagnose:interview-calendar': { question: 'What interviews are happening this week?' },
  'diagnose:data-health': { question: 'Can I trust these numbers?' },

  // Plan
  'plan:hiring-blueprint': { question: 'What will it take to fill my next role, from our own history?' },
  'plan:capacity': { question: 'How many hours do the open reqs need each week, and can the team carry them?' },
  'plan:forecasting': { question: 'Which open roles will land on time, and which are at risk?' },
  'plan:scenarios': { question: 'What happens if we change staffing or the pipeline?' },
  'plan:on-track': { question: 'Will this req start on time, and what moves the date?' },

  // Settings
  'settings:data-import': { question: 'How do I bring in a CSV or Excel export?' },
  'settings:greenhouse-integration': { question: 'Is Greenhouse connected, and is the sync healthy?' },
  'settings:juicebox-integration': { question: 'Is Juicebox connected, so outreach shows up?' },
  'settings:interview-recordings-integration': { question: 'Is BrightHire or Metaview connected, and how many recordings match a Greenhouse interview?' },
  'settings:org-structure': { question: 'Who reports to whom, for the team views?' },
  'settings:column-mapping': { question: 'Which export column feeds which field?' },
  'settings:stage-mapping': { question: 'Which ATS stage counts as which funnel stage?' },
  'settings:interview-steps': { question: 'Which Greenhouse interview step counts as which interview?' },
  'settings:status-mapping': { question: 'Which ATS status means active, hired or closed?' },
  'settings:counting-rules': { question: 'How far back do we load, which timezone cuts the week, and what counts as a held interview?' },
  'settings:sla-settings': { question: 'How long may a step take before it is flagged late?' },
  'settings:pipeline-benchmarks': { question: 'What conversion and volume do we plan with?' },
  'settings:data-masking': { question: 'How are names shown on my screen?' },
  'settings:privacy': { question: 'How does PlatoVue handle my data?' },
  'settings:org-settings': { question: 'Who is in this workspace, and what may they see?' },
  'settings:ai-settings': { question: 'Which AI provider and key does PlatoVue use?' },
  'settings:connected-apps': { question: 'Which apps may read my numbers?' },
  'settings:weekly-email': { question: 'Do I get the Monday email?' },
  'settings:pilot-analytics': { question: 'Who is using PlatoVue, and how often?' },
};

/** The question a page answers, or null when none is written for it. */
export function pageQuestion(navId: string): string | null {
  return PAGE_META[navId]?.question ?? null;
}

/**
 * Pages that answer a neighbouring question. A page lists the others a reader
 * on the wrong page is most likely looking for; the header's ⋯ menu lists them
 * under "Related pages" (PageMoreMenu.tsx). Nav ids, as in PAGE_META.
 */
export const RELATED_PAGES: Record<string, readonly string[]> = {
  // Offers holds every offer out; Forecasting was the Forecast panel's link before the offers moved under Hires.
  'group:command-center': ['diagnose:overview', 'diagnose:offers', 'diagnose:recruiter', 'plan:forecasting'],
  'diagnose:overview': ['group:command-center', 'diagnose:recruiter', 'diagnose:bottlenecks', 'diagnose:data-health'],
  // Recruiter, Productivity and Character sheets are one page's views (pageFolds.ts): its switch links them, so Related names other pages.
  'diagnose:recruiter': ['group:command-center', 'diagnose:overview', 'plan:capacity'],
  // HM friction is a view of Hiring managers.
  'diagnose:hiring-managers': ['diagnose:interviewers', 'diagnose:interview-calendar'],
  'diagnose:interviewers': ['diagnose:hiring-managers', 'diagnose:interview-calendar'],
  'diagnose:interview-calendar': ['diagnose:interviewers', 'diagnose:hiring-managers'],
  'diagnose:sourcers': ['diagnose:source-mix'],
  'diagnose:source-mix': ['diagnose:overview', 'diagnose:offers', 'diagnose:sourcers'],
  // Bottlenecks, Velocity and Quality are one page's views (pageFolds.ts): its switch links them.
  'diagnose:bottlenecks': ['diagnose:offers', 'diagnose:overview', 'diagnose:data-health'],
  'diagnose:velocity': ['diagnose:offers'],
  'diagnose:quality': ['diagnose:offers'],
  'diagnose:offers': ['group:command-center', 'diagnose:overview', 'diagnose:source-mix', 'diagnose:quality', 'diagnose:velocity', 'diagnose:bottlenecks'],
  'diagnose:data-health': ['diagnose:bottlenecks', 'diagnose:overview', 'tab:open-req-status'],
  'tab:open-req-status': ['tab:leader-view', 'tab:pipeline-review', 'plan:on-track', 'diagnose:data-health'],
  'tab:leader-view': ['tab:open-req-status', 'tab:pipeline-review', 'plan:on-track'],
  'tab:pipeline-review': ['tab:open-req-status', 'tab:leader-view'],
  'plan:on-track': ['plan:forecasting', 'plan:capacity', 'plan:scenarios', 'plan:hiring-blueprint', 'tab:open-req-status', 'tab:leader-view'],
  'plan:hiring-blueprint': ['plan:forecasting', 'plan:capacity', 'plan:scenarios', 'plan:on-track'],
  'plan:capacity': ['plan:forecasting', 'plan:scenarios', 'plan:hiring-blueprint', 'plan:on-track', 'diagnose:recruiter'],
  'plan:forecasting': ['group:command-center', 'plan:capacity', 'plan:scenarios', 'plan:hiring-blueprint', 'plan:on-track'],
  'plan:scenarios': ['plan:capacity', 'plan:forecasting', 'plan:hiring-blueprint', 'plan:on-track'],
};

/**
 * The names the ⋯ menu's Related pages read, as the sidebar shows them (AppSidebar
 * describeNavEntry; a test keeps the two equal). Kept here so a page header
 * does not import the sidebar. The Funnel report is reached by link only.
 */
export const RELATED_PAGE_NAMES: Record<string, string> = {
  'group:command-center': 'Command Center',
  'diagnose:overview': 'Overview',
  'diagnose:recruiter': 'Recruiter',
  'diagnose:activity': 'Productivity',
  'diagnose:hiring-managers': 'Hiring managers',
  'diagnose:interviewers': 'Interviewers',
  'diagnose:sourcers': 'Sourcers',
  'diagnose:character-sheets': 'Character sheets',
  'diagnose:interview-calendar': 'Interview calendar',
  'diagnose:data-health': 'Data health',
  'diagnose:source-mix': 'Source mix',
  'diagnose:bottlenecks': 'Bottlenecks',
  'diagnose:velocity': 'Velocity',
  'diagnose:quality': 'Quality',
  'diagnose:offers': 'Offers',
  'tab:open-req-status': 'Open req status',
  'tab:leader-view': 'Leader View',
  'tab:pipeline-review': 'Funnel report',
  'plan:hiring-blueprint': 'Hiring blueprint',
  'plan:on-track': 'On-track plan',
  'plan:capacity': 'Capacity',
  'plan:forecasting': 'Forecasting',
  'plan:scenarios': 'Scenarios',
};

/** The pages related to one, in reading order; empty when none are listed. */
export function relatedPages(navId: string): readonly string[] {
  return RELATED_PAGES[navId] ?? [];
}

/**
 * The related pages this person can open: the On-track plan only while its
 * feature flag is on, the Funnel report only for admins once an org structure
 * is published (the report is built from it, and only admins publish one).
 */
export function availableRelatedPages(navId: string, can: { onTrackPlan: boolean; funnelReport: boolean }): string[] {
  return relatedPages(navId).filter(id => (id !== 'plan:on-track' || can.onTrackPlan) && (id !== 'tab:pipeline-review' || can.funnelReport));
}

/**
 * The scope line on Plan pages (Capacity, Forecasting, Hiring
 * blueprint): they plan for every open req and hide the filter bar. The Source
 * master filter is the one that still narrows them, which AppLayoutV2 says in a notice.
 */
export const PLAN_SCOPE_NOTE = "All open reqs · master filters don't apply";
