/**
 * Ask PlatoVue follows member access: a member asking about a page they
 * cannot open gets no answer from it, only where it lives and who can grant
 * it. The same rule as the Claude connector, whose tools map to pages in
 * server/mcpAccess.mjs (TOOL_PAGES, SECTION_PAGES): a pack section or a
 * topic is open when any of its pages is (canOpenPage).
 *
 * Member access is an app rule, not a data boundary (migration 121): the
 * member's browser holds the rows either way. So the pack keeps every
 * section for the no-AI answers of open topics, and records what is closed;
 * the model, its answer's numbers and the exported pack get only what is
 * open (packForModel).
 */
import type { AskFactPack, IntentResponse } from '../types/askTypes';
import { canOpenPage, type MemberAccess } from './memberAccessRules';

/** Each pack section, by the pages that show it (the connector's sections, page for page). */
export const PACK_SECTION_PAGES: Record<string, string[]> = {
  control_tower: ['group:command-center'],
  explain: ['group:command-center'],
  actions: ['group:command-center'],
  risks: ['group:command-center'],
  forecast: ['group:command-center'],
  velocity: ['group:command-center', 'diagnose:velocity'],
  sources: ['diagnose:source-mix'],
  capacity: ['plan:capacity'],
  recruiter_performance: ['diagnose:recruiter'],
  hiring_manager_ownership: ['diagnose:hiring-managers'],
  bottlenecks: ['diagnose:bottlenecks'],
  outreach: ['diagnose:sourcers'],
  blueprint: ['plan:hiring-blueprint'],
  attention_roles: ['tab:open-req-status'],
};

/** Each guided Ask topic, by the pages that answer it. A topic not listed is always open. */
export const INTENT_PAGES: Record<string, string[]> = {
  whats_on_fire: ['group:command-center'],
  top_risks: ['group:command-center'],
  top_actions: ['group:command-center'],
  why_time_to_offer: ['group:command-center'],
  why_hm_latency: ['group:command-center'],
  stalled_reqs: ['group:command-center'],
  forecast_gap: ['group:command-center'],
  hires_in_month: ['group:command-center'],
  time_to_fill: ['group:command-center', 'diagnose:overview'],
  velocity_summary: ['group:command-center', 'diagnose:velocity'],
  source_mix_summary: ['diagnose:source-mix'],
  outreach_summary: ['diagnose:sourcers'],
  hiring_blueprint: ['plan:hiring-blueprint'],
  capacity_summary: ['plan:capacity'],
  most_productive_recruiter: ['diagnose:recruiter'],
  lowest_performing_recruiter: ['diagnose:recruiter'],
  hm_with_most_open_reqs: ['diagnose:hiring-managers'],
  bottleneck_analysis: ['diagnose:bottlenecks'],
  offer_accept_rate: ['diagnose:offers'],
};

/** Plain names for the pages, for the answer that says where a topic lives. */
const PAGE_NAMES: Record<string, string> = {
  'group:command-center': 'Command Center', 'diagnose:overview': 'Overview', 'diagnose:velocity': 'Velocity',
  'diagnose:bottlenecks': 'Bottlenecks', 'plan:capacity': 'Capacity', 'diagnose:source-mix': 'Source mix',
  'diagnose:recruiter': 'Recruiter', 'diagnose:hiring-managers': 'Hiring managers', 'diagnose:sourcers': 'Sourcers',
  'diagnose:offers': 'Offers', 'plan:hiring-blueprint': 'Hiring Blueprint',
};

const anyOpen = (access: MemberAccess, pages: string[]) => pages.some(page => canOpenPage(access, page));

/** The pack with what this member's pages close recorded in meta.access; the pack itself for full access. */
export function withMemberAccess(pack: AskFactPack, access: MemberAccess | null | undefined): AskFactPack {
  if (!access) return pack;
  const closedSections = Object.entries(PACK_SECTION_PAGES).filter(([, pages]) => !anyOpen(access, pages)).map(([key]) => key);
  const closedIntents = Object.entries(INTENT_PAGES).filter(([, pages]) => !anyOpen(access, pages)).map(([key]) => key);
  if (!closedSections.length && !closedIntents.length) return pack;
  return { ...pack, meta: { ...pack.meta, access: { closed_sections: closedSections, closed_intents: closedIntents } } };
}

/** The pack the model, its answer's numbers and an export may see: closed sections removed. */
export function packForModel(pack: AskFactPack): AskFactPack {
  const closed = pack.meta?.access?.closed_sections;
  if (!closed?.length) return pack;
  const out = { ...pack } as Record<string, unknown>;
  for (const key of closed) delete out[key];
  return out as unknown as AskFactPack;
}

/** The answer to a guided topic this member's pages close; null when it is open. */
export function closedTopicResponse(pack: AskFactPack, intentId: string): IntentResponse | null {
  if (!pack.meta?.access?.closed_intents?.includes(intentId)) return null;
  const pages = (INTENT_PAGES[intentId] ?? []).map(page => PAGE_NAMES[page] ?? page);
  const where = pages.length === 1 ? `the ${pages[0]} page` : `the ${pages.join(' or ')} pages`;
  return {
    answer_markdown: `## Not on your pages\n\nThat answer comes from ${where}, which an admin in your organization has not given you. Ask an admin if you need it.\n`,
    citations: [],
    deep_links: [],
    suggested_questions: [],
  };
}
