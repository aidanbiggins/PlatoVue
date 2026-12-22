/**
 * The Settings map, shared by the Settings page (the rail beside the content,
 * a picker below lg), the phone's Settings strip in the shell, and anything
 * that deep-links into it. Members use the tool but do not configure
 * it: everything except the personal privacy views, your own connected apps and your weekly email is admin-only.
 *
 * Groups read by job (regrouped 2026-10-16): the connections that bring data
 * in, how the numbers are counted, the workspace itself, privacy, and the
 * one-off file import with its mappings.
 */
import type { LucideIcon } from 'lucide-react';
import {
  BarChart3, Building2, Cable, CalendarRange, Columns3, EyeOff, Layers, ListChecks, ListTree, Mail, Network, Plug, Ruler, Send, Shield, Sparkles, Timer, Upload, Video,
} from 'lucide-react';
import type { MobileSubTab } from './MobileNavV2';
import { pageQuestion } from './pageMeta';

export type SettingsSubView =
  | 'org-structure' | 'sla-settings' | 'pipeline-benchmarks' | 'ai-settings' | 'org-settings' | 'data-import' | 'privacy'
  | 'stage-mapping' | 'status-mapping' | 'column-mapping' | 'data-masking' | 'pilot-analytics' | 'greenhouse-integration' | 'juicebox-integration' | 'interview-recordings-integration' | 'connected-apps'
  | 'counting-rules' | 'interview-steps' | 'weekly-email';

export type SettingsGroupId = 'connections' | 'how-we-count' | 'workspace' | 'privacy' | 'file-import';

export const MEMBER_SETTINGS_IDS: ReadonlySet<string> = new Set<SettingsSubView>(['data-masking', 'privacy', 'connected-apps', 'weekly-email']);

/** What a member reads where an admin gets a Set up org structure button (Leader View, Funnel report). */
export const ORG_STRUCTURE_ADMIN_NOTE = 'An organization admin publishes the org structure in Settings › Org structure.';

export interface SettingsEntry {
  id: SettingsSubView;
  /** The label in the settings rail. */
  label: string;
  /** The page heading once the tab is open. */
  title: string;
  /**
   * What the page is for. Not a line on the page: the page's Help article
   * (help/guides/settings.ts), which the "?" beside the heading opens, says
   * the same in its first paragraph (worded to fit the article).
   */
  description: string;
  icon: LucideIcon;
}

export interface SettingsGroup {
  id: SettingsGroupId;
  label: string;
  items: SettingsEntry[];
}

export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    id: 'connections',
    label: 'Connections',
    items: [
      { id: 'greenhouse-integration', label: 'Greenhouse', title: 'Greenhouse', description: 'Connect Greenhouse for a live sync every 10 minutes, see sync status, and set links back to your Greenhouse records.', icon: Plug },
      { id: 'juicebox-integration', label: 'Juicebox', title: 'Juicebox', description: 'Connect your Juicebox account to bring sourcing outreach, replies and agent activity into PlatoVue.', icon: Send },
      { id: 'interview-recordings-integration', label: 'Interview recordings', title: 'Interview recordings', description: 'Connect BrightHire or Metaview to confirm which Greenhouse interviews were recorded, and how long they ran.', icon: Video },
      { id: 'connected-apps', label: 'Connected apps', title: 'Connected apps', description: 'Claude and other apps that read your numbers: connect them, see which you have approved, and disconnect them.', icon: Cable },
      { id: 'ai-settings', label: 'AI assistance', title: 'AI assistance', description: 'Choose a provider, manage credentials, and control when AI features are enabled.', icon: Sparkles },
    ],
  },
  {
    id: 'how-we-count',
    label: 'How we count',
    items: [
      { id: 'counting-rules', label: 'Counting rules', title: 'Counting rules', description: 'The org-wide rules every number follows: the data window, the timezone weeks are cut in, whether a scorecard alone counts as a held interview, and anonymous benchmark sharing.', icon: CalendarRange },
      { id: 'stage-mapping', label: 'Stage mapping', title: 'Stage mapping', description: 'After a CSV import: translate your ATS stages into a consistent recruiting funnel.', icon: Layers },
      { id: 'interview-steps', label: 'Interview steps', title: 'Interview steps', description: 'Choose where each Greenhouse interview step counts: recruiter screen, HM screen, onsite, final, or not at all.', icon: ListTree },
      { id: 'sla-settings', label: 'Response targets', title: 'Response targets', description: 'Set the response times used to flag delays. These are team expectations, not measured outcomes.', icon: Timer },
      { id: 'pipeline-benchmarks', label: 'Pipeline targets', title: 'Pipeline targets', description: 'Configure planning assumptions and funnel targets, separate from the historical rates measured in your data.', icon: Ruler },
    ],
  },
  {
    id: 'workspace',
    label: 'Workspace',
    items: [
      { id: 'org-settings', label: 'Organization and access', title: 'Organization and access', description: 'The workspace name, members, invitations, candidate name access, what AI connections see, and the danger zone.', icon: Building2 },
      { id: 'org-structure', label: 'Org structure', title: 'Org structure', description: 'Upload who reports to whom, for Leader View and team views.', icon: Network },
      { id: 'pilot-analytics', label: 'Usage analytics', title: 'Usage analytics', description: 'Who signs in, which pages they use, and what they changed.', icon: BarChart3 },
      { id: 'weekly-email', label: 'Weekly email', title: 'Weekly email', description: 'Turn your Monday email on or off: the roles that need you, your actions and what changed last week.', icon: Mail },
    ],
  },
  {
    id: 'privacy',
    label: 'Privacy',
    items: [
      { id: 'data-masking', label: 'Data masking', title: 'Data masking', description: 'Choose how identifying information is displayed while you work or share your screen.', icon: EyeOff },
      { id: 'privacy', label: 'Privacy policy', title: 'Privacy policy', description: 'Understand how PlatoVue handles your data.', icon: Shield },
    ],
  },
  {
    id: 'file-import',
    label: 'File import (CSV)',
    items: [
      { id: 'data-import', label: 'Import recruiting data', title: 'Import recruiting data', description: 'Bring in a CSV or Excel export, check its mapping, and review what was captured.', icon: Upload },
      { id: 'column-mapping', label: 'Column mapping', title: 'Column mapping', description: 'After a CSV import: match the columns in your export to the fields PlatoVue uses.', icon: Columns3 },
      { id: 'status-mapping', label: 'Status mapping', title: 'Status mapping', description: 'After a CSV import: define how your ATS statuses identify active, hired, and closed records.', icon: ListChecks },
    ],
  },
];

/** The groups (and the items inside them) this user may open. */
export function settingsGroupsFor(canManage: boolean, hasInterviews = true): SettingsGroup[] {
  return SETTINGS_GROUPS
    .map(g => (canManage ? g : { ...g, items: g.items.filter(i => MEMBER_SETTINGS_IDS.has(i.id)) }))
    // Interview steps place interviews; data with none has nothing to place.
    .map(g => (hasInterviews ? g : { ...g, items: g.items.filter(i => i.id !== 'interview-steps') }))
    .filter(g => g.items.length > 0);
}

/** Whether each inbound connector is connected; null while the state is not yet known. */
export interface SettingsConnectorState {
  greenhouse: boolean | null;
  juicebox: boolean | null;
  /** Interview recordings (BrightHire, Metaview); absent where the caller has not read it, which says nothing. */
  interviewRecordings?: boolean | null;
}

/** Whether the connector this page sets up is connected; null for every other page, and while unknown. */
export function settingsConnectorState(id: SettingsSubView, connectors: SettingsConnectorState): boolean | null {
  if (id === 'greenhouse-integration') return connectors.greenhouse;
  if (id === 'juicebox-integration') return connectors.juicebox;
  if (id === 'interview-recordings-integration') return connectors.interviewRecordings ?? null;
  return null;
}

/** The connector's state in words, beside its name once known. Unknown says nothing. */
export function settingsConnectorStatus(id: SettingsSubView, connectors: SettingsConnectorState): string | null {
  const connected = settingsConnectorState(id, connectors);
  return connected === null ? null : connected ? 'Connected' : 'Not connected';
}

/**
 * The phone's Settings strip and its "All N" list: the pages this person may
 * open, in the rail's order under the rail's group names, each with the
 * question it answers; Greenhouse and Juicebox say whether they are connected.
 */
export function settingsSubTabs(canManage: boolean, hasInterviews = true, connectors?: SettingsConnectorState): MobileSubTab[] {
  return settingsGroupsFor(canManage, hasInterviews).flatMap(group => group.items.map(item => ({
    id: item.id,
    label: item.label,
    description: pageQuestion(`settings:${item.id}`) ?? undefined,
    group: group.label,
    status: (connectors && settingsConnectorStatus(item.id, connectors)) ?? undefined,
  })));
}

/**
 * Where Settings opens for this person: Import for an admin, Data masking for
 * a member, as before the regroup (the first entry of the first group is now
 * Greenhouse, or Connected apps for a member). Never a page whose only
 * content is "Admins manage these settings".
 */
export function settingsLandingFor(canManage: boolean): SettingsSubView {
  return canManage ? 'data-import' : 'data-masking';
}

/** Whether this person may open a settings page (admins: all; members: their own). */
export function canOpenSettingsView(id: SettingsSubView, canManage: boolean): boolean {
  return canManage || MEMBER_SETTINGS_IDS.has(id);
}

export function settingsEntry(id: SettingsSubView): SettingsEntry {
  for (const g of SETTINGS_GROUPS) for (const item of g.items) if (item.id === id) return item;
  return SETTINGS_GROUPS[0].items[0];
}

export function settingsGroupOf(id: SettingsSubView): SettingsGroup {
  return SETTINGS_GROUPS.find(g => g.items.some(i => i.id === id)) ?? SETTINGS_GROUPS[0];
}
