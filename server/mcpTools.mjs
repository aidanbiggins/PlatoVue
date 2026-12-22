// The PlatoVue MCP server's tools (docs/mcp-server-plan-2026-10-08.md §6 and
// docs/mcp-filters-plan-2026-10-09.md §3–§6).
//
// Two data paths, both read through the caller's own Supabase session so
// Row-Level Security decides what is visible:
//   • unfiltered calls read the precomputed, PII-scrubbed AskFactPack from
//     mcp_pack_cache (fast, company-wide);
//   • any call with a filter, and the funnel and requisition tools, read the
//     organization's row snapshot (mcp_row_snapshot_*), resolve the filters
//     against its users, requisitions and org chart, and run the app's own
//     services over the scoped rows, so counts equal the dashboard's.
// No tool builds a pack, reads raw candidate rows from the database, or
// returns a candidate identifier. People are "Recruiter N" / "Manager N"
// unless the organization turned on mcp_show_people_names.
//
// `bundle` is server/assistant.bundle.mjs; `supabase` is a user-scoped client;
// `authInfo` is what mcpAuth verified.

import { McpServer, fromJsonSchema } from '@modelcontextprotocol/server';
import { snapshotFor, payFor, organizationSettings, orgStructureFor, overlayPeopleNames, inTimezone } from './mcpSnapshot.mjs';
import { CallerError, errorBody } from './mcpErrors.mjs';
import { accessFromRow, closedSections, hasLock, lockedInput, maySeePay, outreachBlind, toolRefusal, PAY_HIDDEN_NOTICE, PAY_NOT_IN_SNAPSHOT_NOTICE } from './mcpAccess.mjs';

export const SERVER_INFO = { name: 'PlatoVue', version: '1.4.0' };
export const PERIODS = ['last_90d', 'last_365d'];
const RATE_LIMIT_PER_HOUR = 120;
const MAX_REQ_ROWS = 500;
const MAX_GROUPS = 25;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCOPE_KEYS = ['hiring_managers', 'include_reports', 'recruiters', 'departments', 'req_ids', 'start_date', 'end_date'];
const VIEW_KEY = 'view';

/** Keys that must never leave the server, whatever a pack or row contains. */
const FORBIDDEN_KEYS = /^(candidate_id|candidate_ids|candidate_name|candidate_names|candidate_email|email|emails|phone|full_name|first_name|last_name)$/i;

export function scrubKeys(value) {
  if (Array.isArray(value)) return value.map(scrubKeys);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, inner] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.test(key)) continue;
      out[key] = scrubKeys(inner);
    }
    return out;
  }
  return value;
}

/**
 * A database or upstream failure. Its message carries the raw cause (often
 * PostgREST text) for the server log only; the caller gets UPSTREAM_ERROR.
 */
class UpstreamError extends Error {}
const UPSTREAM_ERROR = Object.freeze(errorBody('upstream_error', 'PlatoVue could not answer just now. Try again in a minute.'));

function text(payload, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(scrubKeys(payload), null, 1) }], isError };
}

/** The one way a tool answers with an error. */
function failure(code, message, param) {
  return text(errorBody(code, message, param), true);
}

function periodOf(args) {
  const period = args?.period || 'last_90d';
  if (!PERIODS.includes(period)) throw new Error(`period must be one of ${PERIODS.join(', ')}`);
  return period;
}

/** True when the call asks for anything the company-wide pack cannot answer. */
export function hasScope(args) {
  if (typeof args?.[VIEW_KEY] === 'string' && args[VIEW_KEY].trim()) return true;
  return SCOPE_KEYS.some(key => {
    const v = args?.[key];
    return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== '' && v !== false;
  });
}

const PEOPLE_NOTE = 'Summary numbers only, the same the PlatoVue dashboard shows. People appear as Recruiter N and Manager N. No candidate names or records.';
const PEOPLE_NOTE_NAMED = 'Summary numbers only, the same the PlatoVue dashboard shows. Recruiter and hiring manager names are shown because an admin turned that on. No candidate names or records.';

/**
 * What a client may assume before calling: a read tool can run without asking,
 * a write tool cannot. PlatoVue's own data is a closed world; a leader link is
 * a page anyone with the address can open.
 */
const READS = Object.freeze({ readOnlyHint: true, openWorldHint: false });
const WRITES = Object.freeze({
  // Saving over a name replaces that view.
  save_view: Object.freeze({ readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }),
  delete_view: Object.freeze({ readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }),
  create_leader_link: Object.freeze({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }),
});

const SECTION_TOOLS = [
  { name: 'get_overview', title: 'Overview', description: 'Pipeline health at a glance: KPIs, velocity, risks and the forecast, as the Command Center shows them.', sections: ['control_tower', 'velocity', 'risks', 'forecast'], tab: 'control-tower' },
  { name: 'get_pipeline', title: 'Pipeline', description: 'Where candidates wait and why: bottleneck stages, recruiter capacity and source mix.', sections: ['bottlenecks', 'capacity', 'sources'], tab: 'bottlenecks' },
  { name: 'get_people', title: 'People', description: 'Recruiter performance and hiring manager ownership, as the Recruiters and Hiring Managers pages show them.', sections: ['recruiter_performance', 'hiring_manager_ownership'], tab: 'recruiter' },
  { name: 'get_actions', title: 'Actions', description: 'Open actions and the explanations behind the main metric movements.', sections: ['actions', 'explain'], tab: 'control-tower' },
];

const OUTREACH_TOOL_DESCRIPTION = 'Juicebox sourcing outreach over the period: people put into outreach, replies so far, who did it, and outreach by the company on each person\'s Juicebox profile (their company when shortlisted, spelled as Juicebox has it; past employers are not in Juicebox). Pass companies to add up every company whose name contains one of those words, any case (["acme", "hooli"]): the answer names each company it added, their combined share of all outreach and how those people replied. Only when Juicebox is connected. Returns the dashboard\'s own numbers, with a link that opens the same view in PlatoVue.';
/** Rows per read of the outreach tables (PostgREST's page). */
const OUTREACH_PAGE = 1000;
const OUTREACH_COLUMNS = 'week_start, recruiter_key, recruiter_email, recruiter_name, enrolled_by, contacted, replied, interested, scheduling, meetings_booked, not_interested, no_reply, still_running, bounced, searches, profiles_viewed, exported, synced_at';
const COMPANY_COLUMNS = 'week_start, company, recruiter_key, recruiter_email, recruiter_name, enrolled_by, contacted, replied, interested, scheduling, question, not_interested, meetings_booked, no_reply, still_running, bounced, cancelled, synced_at';
const missingTable = error => error?.code === '42P01' || error?.code === 'PGRST205';

/**
 * What ask cannot answer safely without: member access on the pack, and the
 * three readers that send a question down the right path. A bundle missing
 * one is refused, never answered unfiltered.
 */
const ASK_BUNDLE_FUNCTIONS = ['withMemberAccess', 'isBlueprintQuestion', 'parseAskScope', 'isOutreachQuestion'];

const BENCHMARK_METRICS = ['ttf_days', 'offer_accept_rate', 'days_to_first_screen', 'scorecard_latency_hours'];

const FUNNEL_WEEKS_AND_DATES = 'Both weeks and start_date/end_date were given (the dates may come from the saved view). Give one: weeks counts back from today; start_date and end_date choose the Monday weeks that cover them.';

const SCOPE_PROPS = {
  view: { type: 'string', description: 'A saved view name (see save_view). Its filters apply first; filters given on the call win over it.' },
  hiring_managers: { type: 'array', items: { type: 'string' }, description: 'Hiring manager names, emails or ids. A name that does not match is an error, never company-wide data.' },
  include_reports: { type: 'boolean', description: 'Also include roles owned by anyone reporting up to those managers (from the organization chart).' },
  recruiters: { type: 'array', items: { type: 'string' }, description: 'Recruiter names, emails or ids. A name that does not match is an error, never company-wide data.' },
  departments: { type: 'array', items: { type: 'string' }, description: 'Greenhouse department or cost center names, whole (any case). One kind per call; a name that does not match is an error.' },
  req_ids: { type: 'array', items: { type: 'string' }, description: 'Requisition ids: Greenhouse job ids, JR numbers or PlatoVue ids.' },
  start_date: { type: 'string', description: 'YYYY-MM-DD, start of the range in the organization timezone. Give end_date too.' },
  end_date: { type: 'string', description: 'YYYY-MM-DD, end of the range in the organization timezone. Give start_date too.' },
};
const ORG_PROP = { organization: { type: 'string', description: 'Organization name or id. Optional when the account has exactly one.' } };
// The defaults of period and weeks stay in words: a client that fills in schema
// defaults would send them beside a saved view's dates and override or refuse it.
const PERIOD_PROP = { period: { type: 'string', enum: PERIODS, description: 'Window when no dates are given. Default last_90d, the dashboard default.' } };

function scopeInput(args) {
  const input = {};
  for (const key of SCOPE_KEYS) if (args?.[key] !== undefined) input[key] = args[key];
  if (args?.period) input.period = args.period;
  return input;
}

/**
 * One request's tool surface. Organizations come from mcp_user_organizations
 * (the caller's own memberships, narrowed by what they ticked on the consent
 * page); every call writes an audit row through mcp_record_call, which also
 * enforces the hourly limit.
 */
export function buildServer({ supabase, authInfo, bundle, env, requestBuild, log, deps = {} }) {
  const server = new McpServer(SERVER_INFO);
  const appOrigin = (env.APP_ORIGIN || 'https://app.platovue.com').replace(/\/+$/, '');
  const clientId = authInfo.clientId;
  // buildServer runs once per request, so this is the organization of the one call being answered.
  let currentOrg = null;

  /**
   * Every tool runs inside this guard: a thrown error becomes the fixed JSON
   * error (never raw database text), its message goes to the server log only,
   * and the call is recorded as 'error' in mcp_audit. The guard itself never throws.
   */
  function guardedTool(name, config, handler) {
    return server.registerTool(name, { ...config, annotations: WRITES[name] ?? READS }, async (args, extra) => {
      try {
        return await handler(args, extra);
      } catch (error) {
        log(`tool ${name} failed: ${error?.message || error}`);
        let org = currentOrg;
        if (!org) {
          try { org = await resolveOrganization(args); } catch { org = null; }
        }
        try {
          await supabase.rpc('mcp_record_outcome', { p_org: org?.id ?? null, p_client_id: clientId, p_tool: name, p_status: 'error' });
        } catch { /* the database is likely what failed; the log line stands */ }
        return text({ ...UPSTREAM_ERROR }, true);
      }
    });
  }

  /** A refusal the caller can act on is answered; a database failure goes up to the guard. */
  function userError(error) {
    if (error instanceof UpstreamError) throw error;
    if (error instanceof CallerError) return failure(error.code, error.message, error.param);
    throw error;
  }

  async function organizations() {
    const { data, error } = await supabase.rpc('mcp_user_organizations', { p_client_id: clientId });
    if (error) throw new UpstreamError(`Could not list organizations: ${error.message}`);
    return (data || []).map(row => ({ id: row.organization_id, name: row.name, role: row.role }));
  }

  async function resolveOrganization(args) {
    const orgs = await organizations();
    if (orgs.length === 0) throw new CallerError('no_organization', 'This PlatoVue account belongs to no organization.');
    const wanted = typeof args?.organization === 'string' ? args.organization.trim() : '';
    if (!wanted) {
      if (orgs.length === 1) return (currentOrg = orgs[0]);
      throw new CallerError('organization_required', `Name the organization: ${orgs.map(o => `${o.name} (${o.id})`).join('; ')}`, 'organization');
    }
    const match = orgs.find(o => o.id === wanted.toLowerCase()) || orgs.find(o => o.name.toLowerCase() === wanted.toLowerCase());
    if (!match) {
      if (UUID.test(wanted)) {
        await supabase.rpc('mcp_record_outcome', { p_org: wanted, p_client_id: clientId, p_tool: 'resolve', p_status: 'denied' });
      }
      throw new CallerError('organization_not_found', `No organization named "${wanted}" is available to this account. Options: ${orgs.map(o => o.name).join(', ')}`, 'organization');
    }
    currentOrg = match;
    return match;
  }

  // What this member may see (member access, migration 121): the same rules
  // as the app. Admins are never restricted. A failed read returns nothing:
  // the connector never guesses that a member has full access.
  const accessByOrg = new Map();
  async function accessFor(org) {
    if (org.role === 'admin') return null;
    if (accessByOrg.has(org.id)) return accessByOrg.get(org.id);
    const { data, error } = await supabase
      .from('member_access')
      .select('pages, locked_filters, hide_offer_pay')
      .eq('organization_id', org.id)
      .eq('user_id', authInfo.extra.userId)
      .maybeSingle();
    if (error) throw new CallerError('upstream_error', 'Could not read what you may see in this organization, so nothing was returned. Try again.');
    const access = accessFromRow(data);
    accessByOrg.set(org.id, access);
    return access;
  }

  async function refuse(org, tool, message, code = 'page_closed') {
    await supabase.rpc('mcp_record_outcome', { p_org: org.id, p_client_id: clientId, p_tool: tool, p_status: 'denied' });
    return failure(code, message);
  }

  /** Whether this call must take the filtered path: the member has filters an admin fixed. */
  async function lockedFor(args) {
    try {
      return hasLock(await accessFor(await resolveOrganization(args)));
    } catch {
      return false; // the path taken reports the error
    }
  }

  async function preferences() {
    const { data, error } = await supabase.from('user_preferences').select('preferences').eq('user_id', authInfo.extra.userId).maybeSingle();
    if (error) throw new UpstreamError(`Could not read saved views: ${error.message}`);
    return data?.preferences ?? {};
  }

  async function savedViews(orgId) {
    return bundle.viewsFrom(await preferences(), orgId);
  }

  async function loadPack(org, period) {
    const { data, error } = await supabase
      .from('mcp_pack_cache')
      .select('pack, as_of, built_at, timezone, data_window_days')
      .eq('organization_id', org.id)
      .eq('scope_key', period)
      .maybeSingle();
    if (error) throw new UpstreamError(`Could not read the data pack: ${error.message}`);
    return data || null;
  }

  async function record(org, tool, asOf) {
    const { data, error } = await supabase.rpc('mcp_record_call', {
      p_org: org.id, p_client_id: clientId, p_tool: tool, p_as_of: asOf, p_limit: RATE_LIMIT_PER_HOUR,
    });
    if (error) throw new UpstreamError(`Could not record the call: ${error.message}`);
    return data;
  }

  async function preparing(org, tool) {
    await supabase.rpc('mcp_record_outcome', { p_org: org.id, p_client_id: clientId, p_tool: tool, p_status: 'no_pack' });
    const { error } = await supabase.rpc('mcp_pack_request', { p_org: org.id });
    if (!error && requestBuild) await requestBuild(org.id);
    const message = 'PlatoVue is preparing this organization\'s data. Ask again in about two minutes.';
    return text({ organization: org.name, status: 'preparing', message, ...errorBody('preparing', message) }, true);
  }

  function limitOutcome(status) {
    if (status === 'rate_limited') return failure('rate_limited', `Over the limit of ${RATE_LIMIT_PER_HOUR} PlatoVue calls per hour. Try again later.`);
    if (status !== 'ok') return failure('organization_not_found', 'This organization is not available to this account.', 'organization');
    return null;
  }

  /** The company-wide path: organization, cached pack, audit row, rate limit. */
  async function withPack(args, tool, fn, { definitionsOnly = false } = {}) {
    let org;
    let access;
    try {
      org = await resolveOrganization(args);
      access = await accessFor(org);
    } catch (error) {
      return userError(error);
    }
    const closed = toolRefusal(access, tool);
    if (closed) return refuse(org, tool, closed);
    // A member with fixed filters never reads the company-wide pack (callers
    // send them down the filtered path); definitions are not data.
    if (hasLock(access) && !definitionsOnly) return refuse(org, tool, 'An admin fixed filters for you, so this answer must be filtered. Ask again naming what you want, or use PlatoVue.', 'filters_locked');
    const period = periodOf(args);
    const cached = await loadPack(org, period);
    if (!cached) return preparing(org, tool);
    const refused = limitOutcome(await record(org, tool, cached.as_of));
    if (refused) return refused;
    const meta = {
      organization: org.name,
      organization_id: org.id,
      period,
      as_of: cached.as_of,
      built_at: cached.built_at,
      timezone: cached.timezone,
      filter_context: cached.pack?.meta?.filter_context ?? null,
      note: PEOPLE_NOTE,
    };
    return fn({ org, period, pack: cached.pack, asOf: new Date(cached.as_of), meta, access });
  }

  /**
   * The filtered path: organization, row snapshot, settings, chart when the
   * reporting line is asked for, scope resolution (an unresolved name is an
   * error), audit row, rate limit, then the computation in the organization's
   * timezone, with people names overlaid when the organization allows it.
   */
  async function withScope(args, tool, fn, { parsedInput = null, parsed = null, withPay = false, skipRecord = false } = {}) {
    let org;
    try {
      org = await resolveOrganization(args);
    } catch (error) {
      return userError(error);
    }
    const snapshot = await snapshotFor(supabase, bundle, org.id, { log });
    if (!snapshot) return preparing(org, tool);
    const settings = await organizationSettings(supabase, org.id);
    let input = scopeInput(args);
    if (parsedInput) input = bundle.mergeViewIntoInput(parsedInput, input);
    let viewUsed = null;
    if (typeof args?.[VIEW_KEY] === 'string' && args[VIEW_KEY].trim()) {
      const views = await savedViews(org.id);
      const found = views.find(v => v.name.toLowerCase() === args[VIEW_KEY].trim().toLowerCase());
      if (!found) {
        await supabase.rpc('mcp_record_outcome', { p_org: org.id, p_client_id: clientId, p_tool: tool, p_status: 'error' });
        return failure('view_not_found', `No saved view named "${args[VIEW_KEY]}". ${views.length ? `Your views: ${views.map(v => v.name).join(', ')}.` : 'Save one with save_view.'}`, 'view');
      }
      input = bundle.mergeViewIntoInput(found.filters, input);
      viewUsed = found.name;
    }
    // Member access: a closed page closes its tool, and filters an admin
    // fixed are forced on after every view and argument, as in the app.
    let access;
    try {
      access = await accessFor(org);
    } catch (error) {
      return userError(error);
    }
    const closed = toolRefusal(access, tool);
    if (closed) return refuse(org, tool, closed);
    const locked = lockedInput(input, access);
    if (!locked.ok) return refuse(org, tool, locked.error, 'filters_locked');
    input = locked.input;
    // A caller's departments of a locked kind give way to the lock.
    if (locked.filters && Array.isArray(input.departments)) {
      const lockedKinds = Object.keys(locked.filters);
      if (lockedKinds.length === 2) delete input.departments;
    }
    let orgStructure = null;
    if (input.include_reports) {
      orgStructure = await orgStructureFor(supabase, org.id);
      if (!orgStructure) {
        await supabase.rpc('mcp_record_outcome', { p_org: org.id, p_client_id: clientId, p_tool: tool, p_status: 'error' });
        return failure('no_org_chart', 'This organization has no published organization chart, so reporting lines cannot be followed. Ask an admin to import one under Settings → Organization structure.', 'include_reports');
      }
    }
    // Pay (get_reqs, get_offers): read and joined only for a member the app lets
    // see pay. The warm snapshot is shared by every caller on this instance, so
    // the gate is here, on this caller's access, every time.
    const pay = withPay ? await payContext(org, access, snapshot) : null;
    const { rows } = snapshot;
    const anonMaps = bundle.buildAnonymizationMaps(rows.users, rows.requisitions);
    const anonLabels = bundle.anonLabelsFrom(anonMaps);
    const resolved = bundle.resolveScope(input, {
      users: rows.users,
      requisitions: rows.requisitions,
      orgStructure,
      showPeopleNames: settings.showPeopleNames,
      timezone: snapshot.timezone,
      now: snapshot.asOf,
      anonLabels,
    });
    if (!resolved.ok) {
      await supabase.rpc('mcp_record_outcome', { p_org: org.id, p_client_id: clientId, p_tool: tool, p_status: 'error' });
      // A member with fixed filters gets no "Closest:" names: they could name people outside their lock.
      const error = hasLock(access) ? resolved.error.replace(/\s*Closest:.*$/s, '') : resolved.error;
      return failure(resolved.code, error, resolved.param);
    }
    const scope = resolved.scope;
    // A locked function or cost center is pinned here, by value: never matched by name.
    if (locked.filters) {
      for (const [key, values] of Object.entries(locked.filters)) scope.filters[key] = [...values];
      scope.echo = { ...scope.echo, locked_by_admin: locked.filters };
    }
    // A caller that records the call itself (save_view's probe) skips it here, so one call is one audit row.
    if (!skipRecord) {
      const refused = limitOutcome(await record(org, tool, snapshot.head.as_of));
      if (refused) return refused;
    }

    const meta = {
      organization: org.name,
      organization_id: org.id,
      as_of: snapshot.head.as_of,
      built_at: snapshot.head.built_at,
      timezone: scope.timezone,
      filter_context: { ...scope.echo, ...(viewUsed ? { view: viewUsed } : {}), ...(parsed ? { parsed_from_question: parsed } : {}) },
      note: settings.showPeopleNames ? PEOPLE_NOTE_NAMED : PEOPLE_NOTE,
    };
    const result = inTimezone(scope.timezone, () => fn({ org, rows, scope, input, asOf: snapshot.asOf, meta, settings, access, pay }));
    const named = overlayPeopleNames(result, rows.users, { enabled: settings.showPeopleNames, anonLabels });
    // An answer that carries an error (the privacy check refused the filtered pack, a plan was refused) is an error to the caller.
    return text(named, !!named?.error);
  }

  /** What a pay-bearing tool gets: the notice to return, and the lookup only when this caller may see pay. */
  async function payContext(org, access, snapshot) {
    if (!maySeePay(access)) return { notice: PAY_HIDDEN_NOTICE, lookup: null };
    let result;
    try {
      result = await payFor(supabase, bundle, org.id, snapshot);
    } catch {
      return { notice: { available: false, reason: 'Pay could not be read just now, so pay fields are left out. Try again.' }, lookup: null };
    }
    if (result.status === 'ok') {
      return { notice: { available: true, note: 'Pay is shown because you may see pay in PlatoVue. A null pay field means none is recorded.' }, lookup: result };
    }
    return { notice: result.status === 'absent' ? PAY_NOT_IN_SNAPSHOT_NOTICE : PAY_HIDDEN_NOTICE, lookup: null };
  }

  function scopedLinks(scope, { includeLeader = false, label = 'Open Open Req Status in PlatoVue' } = {}) {
    const params = new URLSearchParams(bundle.scopeDeepLinkParams(scope));
    const links = [{ label, href: `${appOrigin}/open-req-status?${params}` }];
    if (includeLeader) {
      const leader = new URLSearchParams(bundle.scopeDeepLinkParams(scope));
      links.push({ label: 'Open Leader View in PlatoVue', href: `${appOrigin}/leader?${leader}` });
    }
    return links;
  }

  function links(pack, tab, label, params = {}) {
    const fc = pack?.meta?.filter_context || {};
    const spec = {
      label,
      tab,
      params: {
        ...(fc.date_range_start ? { dateStart: fc.date_range_start } : {}),
        ...(fc.date_range_end ? { dateEnd: fc.date_range_end } : {}),
        ...params,
      },
    };
    return [{ label, href: bundle.deepLinkHref(spec, appOrigin) }];
  }

  // ---- tools ---------------------------------------------------------------

  guardedTool('list_organizations', {
    title: 'List organizations',
    description: 'The PlatoVue organizations this connection can see, with when each one\'s data was last built.',
    inputSchema: fromJsonSchema({ type: 'object', properties: {}, additionalProperties: false }),
  }, async () => {
    try {
      const orgs = await organizations();
      const ids = orgs.map(o => o.id);
      let packs = [];
      let snapshots = [];
      if (ids.length > 0) {
        const { data } = await supabase.from('mcp_pack_cache').select('organization_id, scope_key, as_of, built_at').in('organization_id', ids);
        packs = data || [];
        const { data: heads } = await supabase.from('mcp_row_snapshot_heads').select('organization_id, as_of, built_at, timezone').in('organization_id', ids);
        snapshots = heads || [];
      }
      return text({
        organizations: orgs.map(o => ({
          ...o,
          packs: packs.filter(p => p.organization_id === o.id).map(p => ({ period: p.scope_key, as_of: p.as_of, built_at: p.built_at })),
          snapshot: snapshots.find(s => s.organization_id === o.id) ? { as_of: snapshots.find(s => s.organization_id === o.id).as_of, timezone: snapshots.find(s => s.organization_id === o.id).timezone } : null,
        })),
      });
    } catch (error) {
      return userError(error);
    }
  });

  for (const def of SECTION_TOOLS) {
    guardedTool(def.name, {
      title: def.title,
      description: `${def.description} Returns the dashboard's own numbers for the period or filters, with links that open the same view in PlatoVue.`,
      inputSchema: fromJsonSchema({ type: 'object', properties: { ...ORG_PROP, ...PERIOD_PROP, ...SCOPE_PROPS }, additionalProperties: false }),
    }, async (args) => {
      // A section whose page this member cannot open is left out (member access).
      const pick = (pack, access) => {
        const closed = closedSections(access, def.name);
        const sections = {};
        for (const key of def.sections) {
          sections[key] = closed.includes(key)
            ? { available: false, unavailable_reason: 'Not on a PlatoVue page you can open' }
            : pack?.[key] ?? { available: false, unavailable_reason: 'Not in this pack' };
        }
        return sections;
      };
      if (!hasScope(args) && !(await lockedFor(args))) {
        return withPack(args, def.name, ({ pack, meta, access }) => text({ ...meta, sections: pick(pack, access), deep_links: links(pack, def.tab, `Open ${def.title} in PlatoVue`, def.params) }));
      }
      return withScope(args, def.name, ({ rows, scope, asOf, meta, org, access }) => {
        const built = bundle.filteredPack(rows, scope, { orgId: org.id, orgName: org.name, now: asOf });
        if (built.violations.length > 0) return { ...meta, ...errorBody('privacy_check_failed', 'The filtered pack failed the privacy check and was not returned.') };
        return { ...meta, sections: pick(built.pack, access), deep_links: scopedLinks(scope, { includeLeader: !!scope.echo.include_reports?.requested, label: `Open ${def.title} scope in PlatoVue` }) };
      });
    });
  }

  /**
   * The organization's stored Juicebox outreach, read with the member's own
   * token (migration 125 lets the connection read the four tables; row-level
   * security keeps them to the member's organization). Company tables are
   * null before migration 124.
   */
  async function loadOutreachRows(orgId) {
    const pages = async (table, columns, order) => {
      const out = [];
      for (let from = 0; ; from += OUTREACH_PAGE) {
        let query = supabase.from(table).select(columns).eq('organization_id', orgId).eq('source', 'juicebox');
        for (const column of order) query = query.order(column, { ascending: true });
        const { data, error } = await query.range(from, from + OUTREACH_PAGE - 1);
        if (error) return { error };
        out.push(...(data || []));
        if (!data || data.length < OUTREACH_PAGE) return { rows: out };
      }
    };
    const [weekly, weeks, companies, companyWeeks] = await Promise.all([
      pages('sourcing_activity_weekly', OUTREACH_COLUMNS, ['week_start', 'recruiter_key', 'enrolled_by']),
      pages('sourcing_activity_weeks', 'week_start, synced_at, truncated', ['week_start']),
      pages('sourcing_outreach_company_weekly', COMPANY_COLUMNS, ['week_start', 'company', 'recruiter_key', 'enrolled_by']),
      pages('sourcing_outreach_company_weeks', 'week_start, synced_at, truncated', ['week_start']),
    ]);
    for (const read of [weekly, weeks]) if (read.error) throw new UpstreamError(`Could not read outreach: ${read.error.message}`);
    for (const read of [companies, companyWeeks]) if (read.error && !missingTable(read.error)) throw new UpstreamError(`Could not read outreach by company: ${read.error.message}`);
    return {
      weeklyRows: weekly.rows,
      weeks: weeks.rows,
      companyRows: companies.error ? null : companies.rows,
      companyWeeks: companyWeeks.error ? null : companyWeeks.rows,
    };
  }

  guardedTool('get_outreach', {
    title: 'Outreach',
    description: OUTREACH_TOOL_DESCRIPTION,
    inputSchema: fromJsonSchema({
      type: 'object',
      properties: {
        ...ORG_PROP, ...PERIOD_PROP, ...SCOPE_PROPS,
        companies: { type: 'array', items: { type: 'string' }, description: 'Company names or parts of names to add up, any case, e.g. ["acme", "hooli"].' },
      },
      additionalProperties: false,
    }),
  }, async (args) => {
    const { companies, ...scopeArgs } = args || {};
    // Read before the scoped answer (which is built synchronously). An
    // organization error is reported by withScope itself.
    let loaded = null;
    let loadError = null;
    try {
      const org = await resolveOrganization(scopeArgs);
      const access = await accessFor(org);
      if (!toolRefusal(access, 'get_outreach') && !outreachBlind(access)) loaded = await loadOutreachRows(org.id);
    } catch (error) {
      if (error instanceof UpstreamError) log(`get_outreach read failed: ${error.message}`);
      loadError = error instanceof UpstreamError ? 'Outreach could not be read just now. Try again.' : error.message;
    }
    return withScope(scopeArgs, 'get_outreach', ({ rows, scope, asOf, meta, access }) => {
      const params = new URLSearchParams(bundle.scopeDeepLinkParams(scope));
      params.set('view', 'outreach');
      const link = [{ label: 'Open Outreach in PlatoVue', href: `${appOrigin}/diagnose/sourcers?${params}` }];
      // As in the app: outreach narrows to recruiters only, so any other fixed filter closes it.
      if (outreachBlind(access)) {
        return { ...meta, sections: { outreach: { available: false, unavailable_reason: 'An admin fixed filters for you that Juicebox outreach cannot apply (it is not linked to roles, departments or hiring managers), so it is not shown.' } }, deep_links: link };
      }
      if (!loaded) {
        return { ...meta, sections: { outreach: { available: false, unavailable_reason: loadError ?? 'Outreach could not be read.' } }, deep_links: link };
      }
      const anonMaps = bundle.buildAnonymizationMaps(rows.users, rows.requisitions);
      const outreach = bundle.outreachPackFromRows({ ...loaded, users: rows.users, anonMaps, filters: scope.filters, companies: Array.isArray(companies) ? companies.map(String) : [], now: asOf });
      return { ...meta, sections: { outreach }, deep_links: link };
    });
  });

  guardedTool('ask', {
    title: 'Ask PlatoVue',
    description: 'Ask a recruiting question in plain words (hires last month, offer accept rate, time to fill, what is on fire, stalled roles, bottlenecks, capacity, best or slowest recruiter, hiring manager load, or a hiring plan such as "what would it take to hire 3 senior engineers by March"). Add filters to ask about one manager, team or set of roles. Names, teams and time phrases in the question ("last 4 weeks") become filters, listed under filter_context.parsed_from_question; filters given on the call win. The answer is computed by PlatoVue, with citations and links.',
    inputSchema: fromJsonSchema({
      type: 'object',
      properties: { ...ORG_PROP, ...PERIOD_PROP, ...SCOPE_PROPS, question: { type: 'string', minLength: 1, description: 'The question, in plain words.' } },
      required: ['question'],
      additionalProperties: false,
    }),
  }, async (args) => {
    const missing = ASK_BUNDLE_FUNCTIONS.filter(name => typeof bundle[name] !== 'function');
    // Thrown, so the guard answers upstream_error, logs it and audits it.
    if (missing.length) throw new Error(`The server bundle lacks ${missing.join(', ')}, so ask is refused rather than answered unfiltered.`);
    let question = String(args.question);
    const answerWith = (pack, asOf, meta, access) => {
      // A topic on a page this member cannot open is closed, as in the app's Ask.
      const answer = bundle.answerFromPack(question, bundle.withMemberAccess(pack, access), asOf);
      return {
        ...meta,
        answer_markdown: answer.answer_markdown,
        confidence: answer.confidence ?? null,
        citations: answer.citations,
        deep_links: (answer.deep_links || []).map(spec => ({ label: spec.label, href: bundle.deepLinkHref(spec, appOrigin) })),
        suggested_questions: answer.suggested_questions,
      };
    };
    // A hiring-plan question ("what would it take to hire 3 senior engineers by
    // March?") is answered from the organization's rows by the Hiring Blueprint
    // engine, the same as get_blueprint: the cached packs carry no benchmarks.
    // Matched on the question as asked, BEFORE the scope parser, which would
    // read "by March" or "in Q1" as a time window. A member whose pages do not
    // include the Blueprint (or who has fixed filters, which close every Plan
    // page) falls through to the normal path, where the topic is closed.
    // Explicit filters mean a scoped question, which the Blueprint is not.
    if (hasScope(args) && bundle.isBlueprintQuestion(question)) {
      return failure('plan_not_filterable', 'A hiring plan is for a role, not a filtered scope. Ask again without filters, or call get_blueprint with function, level, hires and start_by.');
    }
    if (!hasScope(args) && bundle.isBlueprintQuestion(question)) {
      let open = false;
      try {
        const org = await resolveOrganization(args);
        const access = await accessFor(org);
        open = !toolRefusal(access, 'get_blueprint') && !toolRefusal(access, 'ask');
      } catch { open = false; }
      if (open) {
        return withScope(args, 'ask', ({ rows, asOf, meta }) => {
          const found = bundle.blueprintFromQuestion(rows, question, { now: asOf });
          return {
            ...meta,
            answer_markdown: found.answer_markdown,
            confidence: null,
            citations: [],
            ...(found.result ? { blueprint: found.result.summary } : {}),
            parsed_from_question: found.parsed ?? null,
            deep_links: found.result ? [blueprintLink(found.result.link)] : [],
            suggested_questions: [],
            hint: 'Answered by the Hiring Blueprint engine. For another role, number of hires or start date, call get_blueprint with function, level, hires and start_by.',
          };
        });
      }
    }
    // Names, teams and time phrases in the question itself become filters
    // (Phase 3): "funnel for a manager's org last 4 weeks". Explicit filters and a
    // saved view win over anything parsed.
    let parsedInput = null;
    let parsed = null;
    {
      let org;
      try { org = await resolveOrganization(args); } catch { org = null; }
      if (org) {
        const snapshot = await snapshotFor(supabase, bundle, org.id, { log });
        if (snapshot) {
          try {
            const found = bundle.parseAskScope(question, { users: snapshot.rows.users, requisitions: snapshot.rows.requisitions, now: snapshot.asOf, timezone: snapshot.timezone });
            // A time phrase the parser could not read is refused, never
            // quietly replaced by the default window (a wrong scope with no
            // warning is the one thing this tool must not do).
            if (found?.unparsed_time) {
              return text({
                ...errorBody('invalid_time_phrase', `I could not read the time phrase "${found.unparsed_time}". Say it like: "last 4 weeks", "last week", "2 weeks ago", "week of Sep 21", "Sep 21 to Sep 27", "last month", "Q3 2026", or pass start_date and end_date as YYYY-MM-DD.`, 'question'),
                rules: bundle.TIME_PHRASE_RULES ?? undefined,
              }, true);
            }
            if (found && Object.keys(found.input || {}).length > 0) {
              parsedInput = found.input;
              parsed = found.parsed;
              question = found.remainder || question;
            }
          } catch (error) {
            log(`ask parse skipped: ${error?.message || error}`);
          }
        }
      }
    }
    // An outreach question reads the stored Juicebox outreach (not in the
    // cached packs), with any companies it names added up, as Ask does.
    let outreachRows = null;
    const outreachQuestion = !!bundle.isOutreachQuestion(question);
    if (outreachQuestion) {
      try {
        const org = await resolveOrganization(args);
        const access = await accessFor(org);
        if (!toolRefusal(access, 'get_outreach') && !outreachBlind(access)) outreachRows = await loadOutreachRows(org.id);
      } catch (error) {
        log(`ask outreach read skipped: ${error?.message || error}`);
      }
    }
    if (!hasScope(args) && !parsedInput && !outreachRows && !(await lockedFor(args))) return withPack(args, 'ask', ({ pack, asOf, meta, access }) => text(answerWith(pack, asOf, meta, access)));
    return withScope(args, 'ask', ({ rows, scope, asOf, meta, org, access }) => {
      const built = bundle.filteredPack(rows, scope, { orgId: org.id, orgName: org.name, now: asOf });
      if (built.violations.length > 0) return { ...meta, ...errorBody('privacy_check_failed', 'The filtered pack failed the privacy check and was not returned.') };
      if (outreachRows) {
        const anonMaps = bundle.buildAnonymizationMaps(rows.users, rows.requisitions);
        built.pack.outreach = bundle.outreachPackFromRows({ ...outreachRows, users: rows.users, anonMaps, filters: scope.filters, question, now: asOf });
      }
      const out = answerWith(built.pack, asOf, meta, access);
      out.deep_links = [...out.deep_links, ...scopedLinks(scope, { includeLeader: !!scope.echo.include_reports?.requested })];
      if (/\b(week|weekly|funnel|stage|screens?|onsites?)\b/i.test(String(args.question))) {
        out.hint = 'For a week-by-week table of candidates ENTERING each stage (recruiter screens, HM screens, onsites, offers, accepted, starts), call get_funnel_weekly with the same filters. The pack numbers here count anyone who reached a stage in the window, so weeks cannot be added up from them.';
      }
      return out;
    }, { parsedInput, parsed });
  });

  guardedTool('get_funnel_weekly', {
    title: 'Weekly funnel',
    description: 'One row per Monday–Sunday week (organization timezone) with candidates entering each stage that week: recruiter screens, hiring manager screens, onsites, offers extended, offers accepted, starts; and beside each stage the interviews held that week (recruiter_screens_held, hm_screens_held, onsites_held, by the Interview Calendar rule, scorecard-only interviews included unless the organization turned them off; null when the data records no interview at the stage). Event-based, not snapshot totals. Filter by manager (with reporting line), recruiter, department or roles; group by hiring manager or department. Choose the weeks with `weeks` (counted back from today) or with start_date and end_date (the Monday weeks that cover the range, counted back from end_date, at most 52), not both; `window` says which weeks were counted.',
    inputSchema: fromJsonSchema({
      type: 'object',
      properties: {
        ...ORG_PROP, ...SCOPE_PROPS,
        weeks: { type: 'integer', minimum: 1, maximum: 52, description: 'How many weeks back, including the current partial week. Default 6. Not with start_date and end_date.' },
        group_by: { type: 'string', enum: ['none', 'hiring_manager', 'department'], default: 'none', description: 'Split the rows per hiring manager or per department.' },
      },
      additionalProperties: false,
    }),
  }, async (args) => {
    const weeksGiven = args?.weeks !== undefined && args?.weeks !== null;
    if (weeksGiven && (args?.start_date || args?.end_date)) return failure('invalid_date_range', FUNNEL_WEEKS_AND_DATES, 'weeks');
    return withScope(args, 'get_funnel_weekly', ({ rows, scope, input, asOf, meta }) => funnelAnswer(args, { rows, scope, input, asOf, meta, weeksGiven }));
  });

  function funnelAnswer(args, { rows, scope, input, asOf, meta, weeksGiven }) {
    // Dates, on the call or from a saved view, choose the weeks; a scope that
    // echoes one range while counting another is the one thing this must not do.
    const datesGiven = !!(input.start_date && input.end_date);
    if (datesGiven && weeksGiven) return { ...meta, ...errorBody('invalid_date_range', FUNNEL_WEEKS_AND_DATES, 'weeks') };
    const weeks = Number.isInteger(args?.weeks) ? Math.min(52, Math.max(1, args.weeks)) : 6;
    const range = datesGiven ? scope.filters.dateRange : undefined;
    if (range) {
      const window = bundle.funnelWindow({ range, now: asOf });
      if (window.weeks === 0) return { ...meta, ...errorBody('invalid_date_range', `start_date is after the data date (${scope.echo.date_range.start} is later than the data as of ${meta.as_of}). Choose dates up to the data date.`, 'start_date') };
      if (window.weeks > 52) return { ...meta, ...errorBody('invalid_date_range', `The dates cover ${window.weeks} weeks; the weekly funnel covers at most 52. Choose a shorter range.`, 'start_date') };
    }
    const groupBy = args?.group_by || 'none';
    const result = bundle.funnelWeekly(rows, scope, { weeks, range, groupBy, now: asOf });
    // Grouping an unfiltered organization by manager can mean hundreds of
    // groups; keep the busiest MAX_GROUPS and say what was left out.
    let groups = result.groups;
    let groupsTruncated = null;
    if (Array.isArray(groups) && groups.length > MAX_GROUPS) {
      const activity = g => (g.rows || []).reduce((n, w) => n + (w.recruiter_screens || 0) + (w.hm_screens || 0) + (w.onsites || 0) + (w.offers_extended || 0) + (w.offers_accepted || 0) + (w.starts || 0), 0);
      groups = [...groups].sort((a, b) => activity(b) - activity(a)).slice(0, MAX_GROUPS);
      groupsTruncated = `Showing the ${MAX_GROUPS} busiest of ${result.groups.length} groups; add a filter (hiring_managers, departments) to see the rest.`;
    }
    return { ...meta, window: result.window, weeks: result.weeks, groups, groups_truncated: groupsTruncated, definitions: result.definitions, deep_links: scopedLinks(scope, { includeLeader: !!scope.echo.include_reports?.requested, label: 'Open Pipeline review in PlatoVue' }).map((l, i) => i === 0 ? { ...l, href: l.href.replace('/open-req-status?', '/pipeline-review?') } : l) };
  }

  guardedTool('get_reqs', {
    title: 'Requisitions',
    description: 'The requisitions in scope, one row each: number, Greenhouse id, title, hiring manager, recruiter, department, location, opened date, days open, last activity, candidates by current stage, offers out, hires, source mix (agency names when the source is an agency), risk flags (stalled, zombie, pipeline_gap) and the pay band (pay_band: min, mid, max, currency; null = no band recorded), as the Open Req Status page shows them. Always the current state: start_date and end_date do not change the rows, and the answer says so under `notes` when they were given. Pay is shown only to people who may see pay in PlatoVue: if an admin hid pay for you, pay_band is left out of every row and the top-level `pay` says so (it is not zero and not empty); then ask an admin of your organization to show pay for you.',
    inputSchema: fromJsonSchema({
      type: 'object',
      properties: {
        ...ORG_PROP, ...SCOPE_PROPS,
        status: { type: 'string', enum: ['open', 'closed', 'all'], default: 'open', description: 'Default open.' },
        sort: { type: 'string', enum: ['days_open', 'last_activity'], default: 'days_open', description: 'Default days_open.' },
      },
      additionalProperties: false,
    }),
  }, async (args) => withScope(args, 'get_reqs', ({ rows, scope, input, asOf, meta, pay }) => {
    const status = ['open', 'closed', 'all'].includes(args?.status) ? args.status : 'open';
    const sort = ['days_open', 'last_activity'].includes(args?.sort) ? args.sort : 'days_open';
    const all = bundle.reqTable(rows, scope, { status, sort, now: asOf, ...(pay.lookup ? { pay: pay.lookup } : {}) });
    const reqs = all.slice(0, MAX_REQ_ROWS);
    return {
      ...meta,
      ...(input.start_date ? { notes: ['Dates were ignored: get_reqs shows requisitions as they stand now.'] } : {}),
      status,
      sort,
      count: all.length,
      truncated: all.length > MAX_REQ_ROWS ? `Showing ${MAX_REQ_ROWS} of ${all.length}; narrow the filters.` : null,
      pay: pay.notice,
      reqs,
      definitions: bundle.reqDefinitions,
      deep_links: scopedLinks(scope, { includeLeader: !!scope.echo.include_reports?.requested }),
    };
  }, { withPay: true }));

  // ---- Phase 2: offers, dispositions, source performance, conversion ------

  guardedTool('get_offers', {
    title: 'Offers',
    description: 'One row per offer extended in the range: role, hiring manager, recruiter, offer date, status (pending, accepted, declined, closed), decision date, start date and the decline reason category, and the pay on the offer (pay: base_salary and currency, sign_on_bonus, sign_on_bonus_amount and sign_on_bonus_currency, equity_amount and equity_type; a null field = not recorded). Pay is shown only to people who may see pay in PlatoVue: if an admin hid pay for you, pay is left out of every row and the top-level `pay` says so (it is not zero and not empty); then ask an admin of your organization to show pay for you. No candidate identifiers or names. "Closed" means the company closed the application after extending; the sync records no rescinded state.',
    inputSchema: fromJsonSchema({
      type: 'object',
      properties: { ...ORG_PROP, ...PERIOD_PROP, ...SCOPE_PROPS, status: { type: 'string', enum: ['all', 'pending', 'accepted', 'declined', 'closed'], default: 'all', description: 'Default all.' } },
      additionalProperties: false,
    }),
  }, async (args) => withScope(args, 'get_offers', ({ rows, scope, asOf, meta, pay }) => {
    const status = ['all', 'pending', 'accepted', 'declined', 'closed'].includes(args?.status) ? args.status : 'all';
    const all = bundle.offersTable(rows, scope, { status, now: asOf, ...(pay.lookup ? { pay: pay.lookup } : {}) });
    const offers = all.slice(0, MAX_REQ_ROWS);
    return {
      ...meta,
      status,
      count: all.length,
      truncated: all.length > MAX_REQ_ROWS ? `Showing ${MAX_REQ_ROWS} of ${all.length}; narrow the filters or the dates.` : null,
      pay: pay.notice,
      offers,
      definitions: bundle.offerDefinitions,
      deep_links: [{ label: 'Open Offers in PlatoVue', href: `${appOrigin}/diagnose/offers?${new URLSearchParams(bundle.scopeDeepLinkParams(scope))}` }, ...scopedLinks(scope, { includeLeader: !!scope.echo.include_reports?.requested })],
    };
  }, { withPay: true }));

  guardedTool('get_dispositions', {
    title: 'Dispositions',
    description: 'Why candidates left in the range, as counts: rejected by the company, withdrew before an offer, or declined an offer; grouped by stage of exit, by source and by the recorded reason category, with the share that has no reason recorded. Never free text, never candidate identifiers.',
    inputSchema: fromJsonSchema({ type: 'object', properties: { ...ORG_PROP, ...PERIOD_PROP, ...SCOPE_PROPS }, additionalProperties: false }),
  }, async (args) => withScope(args, 'get_dispositions', ({ rows, scope, asOf, meta }) => {
    const result = bundle.dispositions(rows, scope, { now: asOf });
    return { ...meta, ...result, deep_links: scopedLinks(scope, { includeLeader: !!scope.echo.include_reports?.requested }) };
  }));

  guardedTool('get_source_performance', {
    title: 'Source performance',
    description: 'Per source category, per named source (agency names included) or per requisition: candidates, screens, hiring manager screens, onsites, offers, hires, and the conversion at each step, for candidates who entered the pipeline in the range.',
    inputSchema: fromJsonSchema({
      type: 'object',
      properties: { ...ORG_PROP, ...PERIOD_PROP, ...SCOPE_PROPS, group_by: { type: 'string', enum: ['category', 'source', 'req'], default: 'category', description: 'Default category.' } },
      additionalProperties: false,
    }),
  }, async (args) => withScope(args, 'get_source_performance', ({ rows, scope, asOf, meta }) => {
    const groupBy = ['category', 'source', 'req'].includes(args?.group_by) ? args.group_by : 'category';
    const result = bundle.sourcePerformance(rows, scope, { groupBy, now: asOf });
    const groups = (result.groups || []).slice(0, MAX_REQ_ROWS);
    return {
      ...meta,
      group_by: groupBy,
      count: (result.groups || []).length,
      truncated: (result.groups || []).length > MAX_REQ_ROWS ? `Showing ${MAX_REQ_ROWS} of ${result.groups.length} groups; narrow the filters.` : null,
      groups,
      definitions: result.definitions,
      deep_links: [{ label: 'Open Source mix in PlatoVue', href: `${appOrigin}/diagnose/sources?${new URLSearchParams(bundle.scopeDeepLinkParams(scope))}` }, ...scopedLinks(scope, { includeLeader: !!scope.echo.include_reports?.requested })],
    };
  }));

  guardedTool('get_conversion', {
    title: 'Stage conversion',
    description: 'Pass-through by stage for the filtered set: screen to HM screen, HM screen to onsite, onsite to offer, offer to hire, and onsite to hire. The cohort is candidates who first entered the from-stage in the range; a pass is reaching the next stage at any time. in_person is not available: the Greenhouse sync records no interview location.',
    inputSchema: fromJsonSchema({ type: 'object', properties: { ...ORG_PROP, ...PERIOD_PROP, ...SCOPE_PROPS }, additionalProperties: false }),
  }, async (args) => withScope(args, 'get_conversion', ({ rows, scope, asOf, meta }) => {
    const result = bundle.conversion(rows, scope, { now: asOf });
    return { ...meta, ...result, deep_links: [{ label: 'Open Bottlenecks in PlatoVue', href: `${appOrigin}/diagnose/bottlenecks?${new URLSearchParams(bundle.scopeDeepLinkParams(scope))}` }, ...scopedLinks(scope, { includeLeader: !!scope.echo.include_reports?.requested })] };
  }));

  // ---- Hiring Blueprint ------------------------------------------------------

  /** The deep link that opens the Hiring Blueprint page on a plan (params written by the page's own writer). */
  function blueprintLink(link) {
    return { label: 'Open Hiring Blueprint in PlatoVue', href: bundle.deepLinkHref({ label: 'Open Hiring Blueprint in PlatoVue', tab: 'hiring-blueprint', params: link.params }, appOrigin) };
  }

  guardedTool('get_blueprint', {
    title: 'Hiring Blueprint',
    description: 'What it would take to hire N people into a role: when they would start (P50, P75 or P90 of past hires like this), whether a start date holds and how likely it is, the date each step must be reached (recruiter screen, hiring manager interview, final interview, offer), how many people must reach each step and per week, and where past hires came from. Computed from the organization\'s own measured hires, by the same engine as the Hiring Blueprint page, so the numbers match it. Counts from the data date. Name the function (required); add level, job_family, location_type or office to narrow the role. Roles with fewer than 5 measured hires use a wider group, and the answer says which. Returns aggregates only (no candidates, requisitions or people), with a link that opens the same plan in PlatoVue. Juicebox outreach and interview hours are on the page, not here.',
    inputSchema: fromJsonSchema({
      type: 'object',
      properties: {
        ...ORG_PROP,
        function: { type: 'string', minLength: 1, description: 'The function, as PlatoVue spells it (any case). A name that does not match is an error that lists the closest ones.' },
        level: { type: 'string', description: 'Optional level within the function (any case).' },
        job_family: { type: 'string', description: 'Optional job family (any case).' },
        location_type: { type: 'string', description: 'Optional location type, for example Remote, Hybrid or Onsite (any case).' },
        office: { type: 'string', description: 'Optional office the role sits in, as the ATS names it, for example "Lakeside, OR" or "USA - Remote" (any case). Narrows the match within the function when there are enough past hires there.' },
        hires: { type: 'integer', minimum: 1, maximum: 50, default: 1, description: 'How many hires. Default 1.' },
        start_by: { type: 'string', description: 'The start date wanted, YYYY-MM-DD. Optional: without it the answer is the date at the chosen confidence.' },
        confidence: { type: 'integer', enum: [50, 75, 90], default: 75, description: 'Confidence the date is read at. Default 75 (the Plan rule).' },
      },
      required: ['function'],
      additionalProperties: false,
    }),
  }, async (args) => {
    const out = await withScope(args, 'get_blueprint', ({ rows, asOf, meta }) => {
      const result = bundle.blueprintFromRows(rows, {
        function: args?.function, level: args?.level, job_family: args?.job_family, location_type: args?.location_type, office: args?.office,
        hires: args?.hires, start_by: args?.start_by, confidence: args?.confidence,
      }, { now: asOf });
      if (!result.ok) return { ...meta, ...errorBody(result.code, result.error, result.param), ...(result.did_you_mean ? { did_you_mean: result.did_you_mean } : {}) };
      return {
        ...meta,
        blueprint: result.summary,
        not_included: 'Juicebox outreach and interview hours (the Hiring Blueprint page adds both) and what-if edits.',
        deep_links: [blueprintLink(result.link)],
      };
    });
    // A refused plan is an error to the caller, not an answer.
    try {
      if (!out.isError && JSON.parse(out.content[0].text).error) return { ...out, isError: true };
    } catch { /* not JSON: leave it */ }
    return out;
  });

  // ---- Phase 3: saved views and leader links ------------------------------

  guardedTool('save_view', {
    title: 'Save a view',
    description: 'Save a named set of filters for this account (for example "team-west" = three hiring managers with their reporting lines). Pass the name as `view` on any tool afterwards. Saving a name that exists in any case replaces that view. Views belong to you, not the organization.',
    inputSchema: fromJsonSchema({
      type: 'object',
      properties: { ...ORG_PROP, name: { type: 'string', minLength: 1, maxLength: 60 }, ...PERIOD_PROP, ...Object.fromEntries(Object.entries(SCOPE_PROPS).filter(([k]) => k !== 'view')) },
      required: ['name'],
      additionalProperties: false,
    }),
  }, async (args) => {
    let org;
    try { org = await resolveOrganization(args); } catch (error) { return userError(error); }
    const name = String(args.name).trim();
    const check = bundle.validateViewName(name);
    if (!check.ok) return failure('invalid_view_name', check.error || 'That view name is not allowed.', 'name');
    const filters = scopeInput(args);
    if (!hasScope({ ...filters })) return failure('view_needs_filter', 'A view needs at least one filter.');
    // Resolve once so a view can never hold a name that does not exist.
    const probe = await withScope({ ...filters, organization: org.id }, 'save_view', ({ scope }) => ({ ok: true, echo: scope.echo }), { skipRecord: true });
    if (probe.isError) return probe;
    const refused = limitOutcome(await record(org, 'save_view', null));
    if (refused) return refused;
    const existing = await preferences();
    const { error } = await supabase.rpc('merge_user_preferences', { p_patch: bundle.viewsPatch(existing, org.id, name, filters, new Date()) });
    if (error) throw new UpstreamError(`Could not save the view: ${error.message}`);
    return text({ saved: name, organization: org.name, filters, views: (await savedViews(org.id)).map(v => v.name) });
  });

  guardedTool('list_views', {
    title: 'List views',
    description: 'Your saved views for an organization, with their filters.',
    inputSchema: fromJsonSchema({ type: 'object', properties: { ...ORG_PROP }, additionalProperties: false }),
  }, async (args) => {
    let org;
    try { org = await resolveOrganization(args); } catch (error) { return userError(error); }
    const views = await savedViews(org.id);
    return text({ organization: org.name, views });
  });

  guardedTool('delete_view', {
    title: 'Delete a view',
    description: 'Remove one of your saved views (the name matches in any case). Deleting a view that does not exist is not an error: the answer says existed: false.',
    inputSchema: fromJsonSchema({ type: 'object', properties: { ...ORG_PROP, name: { type: 'string', minLength: 1 } }, required: ['name'], additionalProperties: false }),
  }, async (args) => {
    let org;
    try { org = await resolveOrganization(args); } catch (error) { return userError(error); }
    const existing = await preferences();
    const removal = bundle.viewDeletePatch(existing, org.id, String(args.name).trim());
    // Idempotent: a retried delete of a view already gone is a success with nothing to write.
    if (removal.removed) {
      const { error } = await supabase.rpc('merge_user_preferences', { p_patch: removal.patch });
      if (error) throw new UpstreamError(`Could not delete the view: ${error.message}`);
    }
    return text({ deleted: removal.name, existed: removal.removed, views: (await savedViews(org.id)).map(v => v.name) });
  });

  guardedTool('create_leader_link', {
    title: 'Create a leader link',
    description: 'A shareable, login-free Leader View page for the scope. The scope must name at least one hiring manager (directly, through include_reports, or via a saved view): a departments-only or req_ids-only scope cannot become a leader link. Shows open roles, pipeline and time to fill for that scope; never candidate names or ids. Expires after 30 days unless told otherwise.',
    inputSchema: fromJsonSchema({
      type: 'object',
      properties: { ...ORG_PROP, ...SCOPE_PROPS, expiry_days: { type: 'integer', enum: [7, 30, 90], default: 30, description: 'Default 30.' } },
      additionalProperties: false,
    }),
  }, async (args) => {
    const expiryDays = [7, 30, 90].includes(args?.expiry_days) ? args.expiry_days : 30;
    const built = await withScope(args, 'create_leader_link', ({ rows, scope, asOf, meta, org, settings }) => {
      const share = bundle.buildLeaderShareInsert(rows, scope, { orgId: org.id, orgName: org.name, expiryDays, namesMasked: !settings.showPeopleNames, now: asOf, userId: authInfo.extra.userId });
      if (!share.ok) return { ...meta, ...errorBody(share.code, share.error, share.param) };
      return { ...meta, __insert: share.row, __path: share.shareUrlPath };
    });
    if (built.isError) return built;
    const payload = JSON.parse(built.content[0].text);
    if (payload.error) return text(payload, true);
    const row = payload.__insert;
    const path = payload.__path;
    delete payload.__insert; delete payload.__path;
    const { error } = await supabase.from('report_shares').insert([row]);
    if (error) throw new UpstreamError(`Could not create the link: ${error.message}`);
    const url = `${appOrigin}${path}`;
    // Warm the live cache so the first reader is not kept waiting (best effort).
    try {
      const warmUrl = `${(env.SUPABASE_URL || env.REACT_APP_SUPABASE_URL || '').replace(/\/+$/, '')}/functions/v1/report-share?token=${encodeURIComponent(row.token)}`;
      const pending = (deps.fetch || globalThis.fetch)(warmUrl).catch(() => undefined);
      if (deps.waitUntil) deps.waitUntil(pending);
    } catch { /* the cron refresh will build it */ }
    return text({ ...payload, url, expires_at: row.expires_at, title: row.title, names_masked: row.payload?.namesMasked ?? null, note: 'Anyone with the link can open it until it expires. It shows no candidate names or ids.' });
  });

  guardedTool('glossary', {
    title: 'Glossary',
    description: 'What each PlatoVue term and metric means, including the stage mapping behind the weekly funnel and the risk flags on requisitions.',
    inputSchema: fromJsonSchema({ type: 'object', properties: { ...ORG_PROP, ...PERIOD_PROP }, additionalProperties: false }),
  }, async (args) => withPack(args, 'glossary', ({ pack, meta }) => text({
    ...meta,
    glossary: pack?.glossary ?? {},
    funnel: bundle.funnelDefinitions,
    requisitions: bundle.reqDefinitions,
    time_phrases: bundle.TIME_PHRASE_RULES ?? null,
    deep_links: links(pack, 'ask', 'Open Ask PlatoVue'),
  }), { definitionsOnly: true }));

  guardedTool('get_benchmarks', {
    title: 'Benchmarks',
    description: 'The organization\'s own benchmark values (time to fill, offer accept rate, days to first screen, scorecard latency) and the anonymous median across PlatoVue customers when enough organizations contribute; suppressed otherwise, with the reason.',
    inputSchema: fromJsonSchema({ type: 'object', properties: { ...ORG_PROP, ...PERIOD_PROP }, additionalProperties: false }),
  }, async (args) => {
    let org;
    try {
      org = await resolveOrganization(args);
    } catch (error) {
      return userError(error);
    }
    try {
      const closed = toolRefusal(await accessFor(org), 'get_benchmarks');
      if (closed) return refuse(org, 'get_benchmarks', closed);
    } catch (error) {
      return userError(error);
    }
    const period = periodOf(args);
    const benchmarkPeriod = period === 'last_365d' ? 'trailing_365d' : 'trailing_90d';
    const refused = limitOutcome(await record(org, 'get_benchmarks', null));
    if (refused) return refused;
    const { data: own, error } = await supabase
      .from('benchmark_snapshots')
      .select('metric_key, period, value, sample_size, computed_at')
      .eq('organization_id', org.id)
      .eq('period', benchmarkPeriod)
      .order('computed_at', { ascending: false });
    if (error) throw new UpstreamError(`Could not read benchmarks: ${error.message}`);
    const latest = new Map();
    for (const row of own || []) if (!latest.has(row.metric_key)) latest.set(row.metric_key, row);
    const metrics = [];
    for (const metric of BENCHMARK_METRICS) {
      const mine = latest.get(metric) || null;
      const { data: cohort, error: cohortError } = await supabase.rpc('benchmark_cohort', { p_metric: metric, p_period: benchmarkPeriod });
      if (cohortError) log(`benchmark_cohort ${metric} failed: ${cohortError.message}`);
      metrics.push({
        metric_key: metric,
        organization: mine ? { value: mine.value, sample_size: mine.sample_size, computed_at: mine.computed_at } : { value: null, sample_size: 0, reason: 'No benchmark row yet' },
        cohort: cohortError ? { suppressed: true, reason: 'The cross-company median could not be read just now.' } : cohort,
      });
    }
    return text({
      organization: org.name,
      organization_id: org.id,
      period: benchmarkPeriod,
      metrics,
      deep_links: [{ label: 'Open Overview in PlatoVue', href: bundle.deepLinkHref({ label: 'Overview', tab: 'overview', params: {} }, appOrigin) }],
      note: 'Aggregates only. The cohort median appears only when at least five organizations contribute and none is more than half the sample.',
    });
  });

  return server;
}
