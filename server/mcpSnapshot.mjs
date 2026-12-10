// The MCP server's view of an organization's row snapshot
// (docs/mcp-filters-plan-2026-10-09.md §2, §4, §5): load it as the signed-in
// user, keep it warm per (organization, snapshot_id) while the function
// instance lives (Vercel Fluid compute reuses instances), read the two
// organization settings every filtered call needs, and overlay real people
// names onto anonymized labels when the organization allows it.
//
// Nothing here uses the service role, and nothing here writes.

const MAX_WARM_ORGS = 4;
const warm = new Map(); // organization_id → { snapshotId, loaded, users, anonLabels }

/** The most recently used snapshots stay; the oldest goes when a fifth arrives. */
function remember(organizationId, entry) {
  warm.delete(organizationId);
  warm.set(organizationId, entry);
  while (warm.size > MAX_WARM_ORGS) warm.delete(warm.keys().next().value);
}

/**
 * Loads the organization's snapshot as the caller. Returns null when none
 * exists yet (the builder has not run for this organization). A head whose
 * snapshot_id matches the warm copy is served from memory without reading
 * the chunks again.
 */
export async function snapshotFor(supabase, bundle, organizationId, { log } = {}) {
  const { data: head, error } = await supabase
    .from('mcp_row_snapshot_heads')
    .select('snapshot_id, as_of, built_at, builder_version, timezone, tables')
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (error) throw new Error(`Could not read the data snapshot: ${error.message}`);
  if (!head) return null;

  const cached = warm.get(organizationId);
  if (cached && cached.snapshotId === head.snapshot_id) {
    remember(organizationId, cached);
    return cached;
  }

  const started = Date.now();
  const loaded = await bundle.loadSnapshot(supabase, organizationId);
  if (!loaded) return null;
  const entry = {
    snapshotId: loaded.head.snapshot_id,
    head: loaded.head,
    rows: loaded.rows,
    asOf: new Date(loaded.head.as_of),
    timezone: loaded.head.timezone || 'UTC',
  };
  remember(organizationId, entry);
  if (log) log(`snapshot ${organizationId} ${loaded.head.snapshot_id} loaded ms=${Date.now() - started} reqs=${loaded.rows.requisitions?.length ?? '?'} cands=${loaded.rows.candidates?.length ?? '?'} events=${loaded.rows.events?.length ?? '?'}`);
  return entry;
}

/**
 * The snapshot's pay, read as the caller and kept beside the warm entry. Call
 * it only for a caller maySeePay allows (mcpTools.withScope does); the entry is
 * shared by every caller on this instance, so the gate is the caller's, never
 * the cache's. Returns { status: 'ok', bands, offers } | { status: 'absent' }
 * (a snapshot built before pay joined it) | { status: 'hidden' } (the caller's
 * token cannot read the pay chunks: migration 128). A hidden result is not
 * kept, so a later caller who may see pay reads it afresh.
 */
export async function payFor(supabase, bundle, organizationId, entry) {
  if (entry.pay) return entry.pay;
  const result = await bundle.loadSnapshotPay(supabase, organizationId, entry.head);
  if (result.status === 'hidden') return result;
  entry.pay = result.status === 'ok' ? { status: 'ok', ...bundle.payLookup(result.lines) } : result;
  return entry.pay;
}

/** The two settings a filtered call needs, read through the organizations policy. */
export async function organizationSettings(supabase, organizationId) {
  const { data, error } = await supabase
    .from('organizations')
    .select('name, mcp_show_people_names')
    .eq('id', organizationId)
    .maybeSingle();
  if (error) throw new Error(`Could not read organization settings: ${error.message}`);
  return { name: data?.name ?? 'Organization', showPeopleNames: data?.mcp_show_people_names === true };
}

/** The published org chart, read as the caller; null when the organization has none. */
export async function orgStructureFor(supabase, organizationId) {
  const { data, error } = await supabase.rpc('read_org_structure', { p_org: organizationId });
  if (error) throw new Error(`Could not read the organization chart: ${error.message}`);
  if (!data) return null;
  // The RPC returns the stored payload (jsonb) or a row carrying it.
  if (Array.isArray(data)) return data[0]?.payload ?? data[0] ?? null;
  return data.payload ?? data;
}

/**
 * Real names beside anonymized labels, only when the organization allows it.
 * Walks the response and, wherever an object carries an `anonymized_label`
 * (or a known people-id field), adds `name`. Candidate rows are never named:
 * the snapshot carries no candidate names, so there is nothing to add.
 */
export function overlayPeopleNames(value, users, { enabled, anonLabels }) {
  if (!enabled) return value;
  const byId = new Map(users.map(u => [u.user_id, u.name]).filter(([, name]) => typeof name === 'string' && name));
  const byLabel = new Map();
  for (const u of users) {
    const label = anonLabels?.(u.user_id);
    if (label && u.name) byLabel.set(label, u.name);
  }
  const idKeys = ['hiring_manager_id', 'recruiter_id', 'user_id', 'anonymized_id', 'label_id', 'key'];
  const listKeys = ['hiring_manager_ids', 'recruiter_ids'];
  const walk = (node) => {
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(node)) out[k] = walk(v);
      if (typeof out.anonymized_label === 'string' && !out.name) {
        const name = byLabel.get(out.anonymized_label) || (typeof out.anonymized_id === 'string' ? byId.get(out.anonymized_id) : undefined);
        if (name) out.name = name;
      }
      for (const key of idKeys) {
        if (typeof out[key] !== 'string' || !byId.has(out[key])) continue;
        const target = key === 'key' || key === 'label_id' || key === 'anonymized_id' ? 'name' : `${key.replace(/_id$/, '')}_name`;
        if (!out[target]) out[target] = byId.get(out[key]);
      }
      for (const key of listKeys) {
        if (!Array.isArray(out[key])) continue;
        const names = out[key].map(id => (typeof id === 'string' ? byId.get(id) : undefined)).filter(Boolean);
        if (names.length > 0 && !out[`${key.replace(/_ids$/, '')}_names`]) out[`${key.replace(/_ids$/, '')}_names`] = names;
      }
      return out;
    }
    return node;
  };
  return walk(value);
}

/** Runs a synchronous computation with the process clock in the organization's timezone. */
export function inTimezone(timezone, fn) {
  if (typeof process === 'undefined' || !timezone) return fn();
  const previous = process.env.TZ;
  process.env.TZ = timezone;
  try {
    return fn();
  } finally {
    if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous;
  }
}

/** For tests: forget everything warm. */
export function resetWarmSnapshots() {
  warm.clear();
}
