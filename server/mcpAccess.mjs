// Member access for the connector: the same restrictions the app applies
// (migration 121, services/memberAccessService.ts), applied to every tool.
//
// The owner's rule (2026-10-14): someone using PlatoVue through Claude sees
// what they would see in the app, no more. Pages they cannot open close the
// tools that answer those pages' questions; filters an admin fixed for them
// are forced onto every answer (the company-wide pack is never used for
// them); pay (req bands, offer pay) is returned by get_reqs and get_offers
// only when maySeePay, the app's own rule. Admins are never restricted.

/**
 * The pages each tool answers from, as nav ids. A tool is open when any of
 * its pages is. A tool not listed reads no organization data of its own
 * (glossary, saved views, the organization list) and is always open.
 */
export const TOOL_PAGES = {
  get_overview: ['group:command-center'],
  get_actions: ['group:command-center'],
  // The app shows benchmarks on the Overview page only.
  get_benchmarks: ['diagnose:overview'],
  get_funnel_weekly: ['group:command-center', 'diagnose:overview'],
  get_conversion: ['group:command-center', 'diagnose:overview', 'diagnose:velocity'],
  // A Plan page: closed to members with fixed filters (filterBlind), as in the app.
  get_blueprint: ['plan:hiring-blueprint'],
  get_pipeline: ['diagnose:bottlenecks', 'plan:capacity', 'diagnose:source-mix'],
  get_people: ['diagnose:recruiter', 'diagnose:hiring-managers'],
  get_outreach: ['diagnose:sourcers'],
  get_reqs: ['tab:open-req-status'],
  get_offers: ['diagnose:offers'],
  get_dispositions: ['diagnose:quality'],
  get_source_performance: ['diagnose:source-mix'],
  create_leader_link: ['tab:leader-view'],
  ask: ['tab:ask-platovue'],
};

/**
 * Tools that answer several pages section by section: a section whose page is
 * closed is left out, so an open page never carries a closed one's numbers.
 */
export const SECTION_PAGES = {
  get_pipeline: { bottlenecks: ['diagnose:bottlenecks'], capacity: ['plan:capacity'], sources: ['diagnose:source-mix'] },
  get_people: { recruiter_performance: ['diagnose:recruiter'], hiring_manager_ownership: ['diagnose:hiring-managers'] },
};

/** The sections of a tool this member's pages close. */
export function closedSections(access, tool) {
  const map = SECTION_PAGES[tool];
  if (!access || !map) return [];
  return Object.entries(map).filter(([, pages]) => !pages.some(p => pageOpen(access, p))).map(([key]) => key);
}

/** Plain names for the pages, for a refusal that says which page to ask for. */
const PAGE_NAMES = {
  'group:command-center': 'Command Center', 'diagnose:overview': 'Overview', 'diagnose:velocity': 'Velocity',
  'diagnose:bottlenecks': 'Bottlenecks', 'plan:capacity': 'Capacity', 'diagnose:source-mix': 'Source mix',
  'diagnose:recruiter': 'Recruiter', 'diagnose:hiring-managers': 'Hiring managers', 'diagnose:sourcers': 'Sourcers',
  'tab:open-req-status': 'Open req status', 'diagnose:offers': 'Offers', 'diagnose:quality': 'Quality',
  'tab:leader-view': 'Leader View', 'tab:ask-platovue': 'Ask PlatoVue', 'plan:hiring-blueprint': 'Hiring Blueprint',
};

/** The access row as the app reads it; null is full access. */
export function accessFromRow(row) {
  if (!row) return null;
  const lock = row.locked_filters && typeof row.locked_filters === 'object' ? row.locked_filters : {};
  const lockedFilters = {};
  for (const [k, v] of Object.entries(lock)) {
    if (Array.isArray(v) && v.length > 0) lockedFilters[k] = v.filter(x => typeof x === 'string');
  }
  return { pages: Array.isArray(row.pages) ? row.pages : null, lockedFilters, hideOfferPay: !!row.hide_offer_pay };
}

/**
 * Whether this member may see pay: the app's rule (memberAccessService.ts,
 * `hideOfferPay`; migration 121 hide_offer_pay). An admin has no access row
 * here (accessFor returns null) and always may. A member whose row hides
 * offer pay gets no pay field of any kind from the connector, the req pay
 * bands included, which is stricter than the app (the app blanks offer
 * amounts only). Migration 128's member_sees_offer_pay holds the same rule
 * for the pay chunks.
 */
export function maySeePay(access) {
  return !access || access.hideOfferPay !== true;
}

/** What a tool tells the assistant about pay when it is left out. */
export const PAY_HIDDEN_NOTICE = {
  available: false,
  reason: 'An admin in your organization hid pay for you in PlatoVue, so pay bands and offer pay are left out of this answer. They are not zero and not empty. Ask an admin of your organization to show pay for you if you need it.',
};
export const PAY_NOT_IN_SNAPSHOT_NOTICE = {
  available: false,
  reason: 'Pay is not in this organization\'s data snapshot yet. It is added the next time the snapshot rebuilds. Pay fields are left out, so a missing band here does not mean none is recorded.',
};

export function hasLock(access) {
  return !!access && Object.values(access.lockedFilters || {}).some(v => v.length > 0);
}

/**
 * The app's page rule (src/productivity-dashboard/services/memberAccessRules.ts,
 * held equal by a test): a page that cannot apply fixed filters is closed to
 * a member who has them (every Plan page, the Funnel report, and Leader View
 * when hiring managers are fixed); otherwise the member's page list decides.
 */
export function filterBlind(page, access) {
  if (!hasLock(access)) return false;
  if (page.startsWith('plan:') || page === 'tab:pipeline-review') return true;
  return page === 'tab:leader-view' && (access.lockedFilters.hiringManagerIds?.length ?? 0) > 0;
}

/**
 * The app's outreach rule (memberAccessRules.ts outreachBlind, held equal by
 * a test): outreach narrows to recruiters only, so any other fixed filter
 * closes it.
 */
export function outreachBlind(access) {
  if (!hasLock(access)) return false;
  return Object.entries(access.lockedFilters).some(([key, values]) => key !== 'recruiterIds' && values.length > 0);
}

/**
 * Pages folded into another as a view (memberAccessRules.ts, held equal by a
 * test): a grant for either id opens both.
 */
const FOLDED_PAGE_PARENT = {
  'diagnose:hm-friction': 'diagnose:hiring-managers',
  'plan:capacity-rebalancer': 'plan:capacity',
};

function accessIdsOf(page) {
  const parent = FOLDED_PAGE_PARENT[page] ?? page;
  return [parent, ...Object.keys(FOLDED_PAGE_PARENT).filter(child => FOLDED_PAGE_PARENT[child] === parent)];
}

export function pageOpen(access, page) {
  if (!access) return true;
  if (filterBlind(page, access)) return false;
  return access.pages === null || accessIdsOf(page).some(id => access.pages.includes(id));
}

/** Null when the tool is open to this member; otherwise the refusal. */
export function toolRefusal(access, tool) {
  const pages = TOOL_PAGES[tool];
  if (!access || !pages) return null;
  if (pages.some(p => pageOpen(access, p))) return null;
  const names = pages.map(p => PAGE_NAMES[p] || p);
  return `An admin in your organization limited the PlatoVue pages you can open, and this answer comes from ${names.length === 1 ? 'a page' : 'pages'} you don't have (${names.join(', ')}). Ask an admin if you need it.`;
}

/**
 * The tool's filters with the member's locked filters forced on, the way the
 * app holds them: a locked dimension is what the admin set, whatever the
 * call asked for. People are resolved by id; a locked function or cost
 * center is pinned onto the resolved filters (`filters`, applied after the
 * scope resolves), never matched by name, so a cost center can never be read
 * as a function of the same name. A caller's departments of the locked kind
 * give way to the lock. Filters the connector cannot apply are refused rather
 * than dropped, so a lock never quietly widens.
 */
export function lockedInput(input, access) {
  if (!hasLock(access)) return { ok: true, input, filters: null };
  const lock = access.lockedFilters;
  const out = { ...input };
  const filters = {};
  const unsupported = [];
  // A hiring manager lock that follows the leader's reporting line (the app's
  // followsHiringManagerTeam): the same org chart walk include_reports does.
  // A chart that cannot place the leader makes the scope refuse, never widen.
  const team = (lock.hiringManagerIds?.length ?? 0) > 0 && Array.isArray(lock.hiringManagerScope) && lock.hiringManagerScope.includes('team');
  for (const [key, values] of Object.entries(lock)) {
    if (!values.length) continue;
    if (key === 'recruiterIds') out.recruiters = [...values];
    else if (key === 'hiringManagerIds') {
      out.hiring_managers = [...values];
      // Following reporting lines would reach managers outside the lock,
      // unless the lock itself is the leader's team.
      if (team) out.include_reports = true;
      else delete out.include_reports;
    } else if (key === 'hiringManagerScope' && team) continue;
    else if (key === 'functions' || key === 'costCenters') filters[key] = [...values];
    else unsupported.push(LOCK_NAMES[key] || key);
  }
  if (unsupported.length) {
    return {
      ok: false,
      error: `An admin fixed filters for you that the Claude connector cannot apply yet (${unsupported.join(', ')}), so it cannot answer without showing more than you can see in PlatoVue. Use PlatoVue itself, or ask an admin.`,
    };
  }
  return { ok: true, input: out, filters: Object.keys(filters).length ? filters : null };
}

const LOCK_NAMES = {
  businessUnits: 'Business unit', jobFamilies: 'Job family', levels: 'Level', regions: 'Region', locationTypes: 'Location type', sources: 'Source',
};
