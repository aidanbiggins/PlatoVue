/**
 * The page finder's index (PageFinder.tsx, Cmd/Ctrl+K): every page in the
 * sidebar's catalog, every Settings entry this person may open, the two Open
 * req status views that have their own address, and the keyboard shortcuts.
 *
 * Built from the same sources the sidebar and Settings read (NAV_CATALOG via
 * describeNavEntry, pageMeta.ts, settingsNav.tsx), so a renamed page is found
 * by its new name without touching this file.
 */
import { DATA_HEALTH_NAV_ID, NAV_CATALOG, describeNavEntry } from './AppSidebar';
import { foldPageOf, foldViewIds } from './pageFolds';
import { isGroupId, parseNavId } from '../../services/navLayout';
import { pageQuestion } from './pageMeta';
import { settingsGroupsFor, type SettingsSubView } from './settingsNav';

/** Where a result goes. The shell turns it into its own navigation call. */
export type FinderTarget =
  /** A top-level page or section ('command-center', 'plan', 'open-req-status', …). */
  | { kind: 'tab'; tab: string }
  /** A page inside Command Center or Plan, by its sidebar id. */
  | { kind: 'page'; id: string }
  | { kind: 'settings'; id: SettingsSubView }
  /** A view with its own address (a query string on a page). */
  | { kind: 'path'; path: string }
  /** Shows the keyboard shortcuts inside the finder. */
  | { kind: 'shortcuts' };

export interface FinderItem {
  key: string;
  name: string;
  /** Where it lives: "Command Center", "Plan", "Settings › Mapping", … */
  section: string;
  /** The question the page answers (pageMeta.ts), or the entry's description. */
  question: string;
  /** A short note beside the section, e.g. "removed from your sidebar". */
  note?: string;
  target: FinderTarget;
  /** Lower-cased text the query is matched against. */
  haystack: string;
}

export interface FinderIndexOptions {
  /** Admins see every Settings entry; members their own three. */
  canManage: boolean;
  isSuperAdmin?: boolean;
  /** Whether a feature-flagged Plan page is switched on (On-track plan). */
  isAvailable?: (navId: string) => boolean;
  /** Ids this person removed from their sidebar: still found, and marked. */
  removed?: readonly string[];
  /** Whether this person can open the Funnel report (an admin; it is reached by link, not the sidebar). */
  funnelReport?: boolean;
}

const lower = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(' ').toLowerCase();

/** Words people type that the page names do not carry. Search help only, not names. */
const EXTRA_WORDS: Record<string, string> = {
  'diagnose:offers': 'decline declined accept accepted offer letters',
  'diagnose:source-mix': 'channels sources referral inbound',
  'diagnose:sourcers': 'sourcing outreach juicebox',
  'diagnose:hiring-managers': 'hm pending actions waiting',
  'diagnose:interview-calendar': 'schedule interviews week',
  'diagnose:interviewers': 'scorecards panel load',
  'diagnose:activity': 'goals weekly activity',
  'diagnose:data-health': 'data quality hygiene stalled zombie ghost',
  'diagnose:bottlenecks': 'stuck stage wait sla',
  'tab:open-req-status': 'requisitions reqs roles ors',
  'tab:leader-view': 'exec executive coo share',
  'tab:ask-platovue': 'ai assistant question chat',
  'plan:capacity': 'workload hours rebalance move reqs over capacity',
  'plan:forecasting': 'forecast at risk',
  'plan:on-track': 'target start date',
  'tab:pipeline-review': 'funnel report weekly funnel org groups',
  'settings:interview-steps': 'interview step kit milestone screen onsite final ignore unmapped',
  'settings:counting-rules': 'timezone time zone week data window scorecard benchmarks sharing',
  'settings:sla-settings': 'sla response target',
  'settings:pipeline-benchmarks': 'conversion funnel targets',
  'settings:greenhouse-integration': 'ats sync harvest connect',
  'settings:juicebox-integration': 'outreach sourcing connect',
  'settings:interview-recordings-integration': 'brighthire metaview recording recorded calls connect',
  'settings:data-import': 'csv excel upload file',
  'settings:org-settings': 'members invites invitations team access name',
  'settings:ai-settings': 'openai anthropic key byok model',
  'settings:connected-apps': 'claude mcp',
  'settings:weekly-email': 'monday digest unsubscribe notifications',
  'settings:data-masking': 'names hide anonymize pii',
};

const TOP_SECTION = 'Navigation';

export function buildFinderIndex({ canManage, isSuperAdmin = false, isAvailable = () => true, removed = [], funnelReport = false }: FinderIndexOptions): FinderItem[] {
  const items: FinderItem[] = [];
  const removedSet = new Set(removed);

  const navItem = (navId: string, section: string) => {
    if (!isAvailable(navId)) return;
    const meta = describeNavEntry(navId);
    const { bucket, id } = parseNavId(navId);
    const target: FinderTarget = bucket === 'group'
      ? { kind: 'tab', tab: id }
      : bucket === 'tab' ? { kind: 'tab', tab: id } : { kind: 'page', id };
    const question = pageQuestion(navId) ?? '';
    items.push({
      key: navId,
      name: meta.label,
      section,
      question,
      note: removedSet.has(foldPageOf(navId)) ? 'removed from your sidebar' : undefined,
      target,
      haystack: lower(meta.label, section, question, EXTRA_WORDS[navId]),
    });
  };

  for (const navId of NAV_CATALOG.top) {
    // A section is not a page: its pages are found one by one, under its name.
    if (!isGroupId(navId)) navItem(navId, TOP_SECTION);
    const children = NAV_CATALOG.groups[navId];
    if (children) {
      const sectionName = describeNavEntry(navId).label;
      // A folded page's views are found one by one, as before the fold (pageFolds.ts).
      for (const child of children) {
        for (const view of foldViewIds(child)) navItem(view, view === child ? sectionName : `${sectionName} › ${describeNavEntry(child).label}`);
      }
    }
  }
  // Data health sits by Settings and Help, outside the sections.
  navItem(DATA_HEALTH_NAV_ID, TOP_SECTION);

  // The view folded into a page (2026-10-16), with its own address.
  const foldedView = (navId: string, key: string, name: string, section: string, path: string, words: string) => {
    if (!isAvailable(navId)) return;
    const question = pageQuestion(navId) ?? '';
    items.push({ key, name, section, question, target: { kind: 'path', path }, haystack: lower(name, section, question, words) });
  };
  foldedView('diagnose:hiring-managers', 'view:hm-friction', 'HM friction', 'People › Hiring managers', '/diagnose/hiring-managers?view=friction', 'hiring manager feedback latency slow time tax');

  // The Funnel report has no sidebar row; it is found here by name.
  if (funnelReport && isAvailable('tab:pipeline-review')) {
    const question = pageQuestion('tab:pipeline-review') ?? '';
    items.push({
      key: 'tab:pipeline-review',
      name: 'Funnel report',
      section: TOP_SECTION,
      question,
      target: { kind: 'tab', tab: 'pipeline-review' },
      haystack: lower('Funnel report', TOP_SECTION, question, EXTRA_WORDS['tab:pipeline-review']),
    });
  }

  // The two Open req status views a link can open on their own.
  items.push(
    {
      key: 'ors:data', name: 'Data gaps', section: 'Open req status', question: 'Which roles lack the data some checks need?',
      target: { kind: 'path', path: '/open-req-status?view=data' },
      haystack: lower('Data gaps', 'Open req status', 'missing data roles reqs'),
    },
    {
      key: 'ors:paused', name: 'Paused roles', section: 'Open req status', question: 'Which roles are on hold?',
      target: { kind: 'path', path: '/open-req-status?view=paused' },
      haystack: lower('Paused roles', 'Open req status', 'on hold paused reqs'),
    },
  );

  if (isSuperAdmin) {
    for (const tab of ['benchmarks', 'organizations'] as const) {
      const name = tab === 'benchmarks' ? 'Benchmarks' : 'Organizations';
      const question = pageQuestion(`tab:${tab}`) ?? '';
      items.push({ key: `tab:${tab}`, name, section: 'PlatoVue staff', question, target: { kind: 'tab', tab }, haystack: lower(name, 'PlatoVue staff', question) });
    }
  }

  for (const group of settingsGroupsFor(canManage)) {
    for (const entry of group.items) {
      const navId = `settings:${entry.id}`;
      const section = `Settings › ${group.label}`;
      const question = pageQuestion(navId) ?? entry.description;
      items.push({
        key: navId,
        name: entry.label,
        section,
        question,
        target: { kind: 'settings', id: entry.id },
        haystack: lower(entry.label, 'settings', group.label, question, entry.description, EXTRA_WORDS[navId]),
      });
    }
  }

  items.push({
    key: 'tab:help',
    name: 'Help',
    section: 'Help',
    question: pageQuestion('tab:help') ?? 'How do I use PlatoVue?',
    target: { kind: 'tab', tab: 'help' },
    haystack: lower('Help guide guides documentation docs how to manual support faq glossary', pageQuestion('tab:help') ?? undefined),
  });

  items.push({
    key: 'shortcuts',
    name: 'Keyboard shortcuts',
    section: 'Help',
    question: 'Which keys do what in PlatoVue?',
    target: { kind: 'shortcuts' },
    haystack: lower('Keyboard shortcuts keys help hotkeys', 'cmd ctrl k b escape'),
  });

  return items;
}

/**
 * The items that match a query, best first. Every word of the query must
 * appear somewhere in the item (name, section, question, description). A
 * name that starts with the query ranks first, then a name that holds it,
 * then everything else in index order. An empty query returns the index.
 */
export function matchFinder(index: readonly FinderItem[], query: string): FinderItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...index];
  const words = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: FinderItem; score: number; order: number }> = [];
  index.forEach((item, order) => {
    if (!words.every(word => item.haystack.includes(word))) return;
    const name = item.name.toLowerCase();
    const score = name.startsWith(q) ? 0
      : name.includes(q) ? 1
      : words.every(word => name.includes(word)) ? 2
      : item.question.toLowerCase().includes(q) ? 3
      : 4;
    scored.push({ item, score, order });
  });
  return scored.sort((a, b) => a.score - b.score || a.order - b.order).map(entry => entry.item);
}

/** The keys PlatoVue answers to (keyboardShortcuts.ts), for the finder's shortcuts view. */
export { KEYBOARD_SHORTCUTS } from './keyboardShortcuts';
