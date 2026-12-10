// The talent market beside a Hiring Blueprint (pilot, owner 2026-10-22).
//
// For one role (a job title) and one place (an office), three public or
// licensed sources, read live and cached per organization (131):
//
//   O*NET 30.2 alternate titles (U.S. Department of Labor, CC BY 4.0): which
//     federal occupation (SOC) a job title is. A title can be several
//     ("Controls Engineer" is listed under chemical, electrical and other
//     engineers), so the best match is shown by name and can be changed.
//   BLS OEWS (public domain): people employed in that occupation in the
//     office's metro area, their median annual wage, and how concentrated the
//     occupation is there against the whole country (location quotient), with
//     the national figures beside them.
//   People Data Labs (only when PDL_API_KEY is set and PDL_ENABLED=1, which
//     is switched on once a test search has returned a believable count): how
//     many people hold the title in that metro now. PDL bills per person record returned, so one
//     record comes back with each count; it is dropped unread and never
//     stored or logged. Only the total is kept.
//
// Nothing here feeds the plan: it is context beside it. Every figure names its
// source and year. An office is matched to a metro by the metro's own name;
// a place that is not a principal city ("Lakeside, OR") gets no guess, only
// the state's areas to pick from. "Remote" means the whole country.

const UA = 'PlatoVue/1.0 (+https://platovue.com)';
const DAY = 86_400_000;
const LOOKUP_TTL = DAY;
export const CACHE_TTL_DAYS = 30;

const STATES = {
  AL: 'alabama', AK: 'alaska', AZ: 'arizona', AR: 'arkansas', CA: 'california', CO: 'colorado', CT: 'connecticut', DE: 'delaware',
  DC: 'district of columbia', FL: 'florida', GA: 'georgia', HI: 'hawaii', ID: 'idaho', IL: 'illinois', IN: 'indiana', IA: 'iowa',
  KS: 'kansas', KY: 'kentucky', LA: 'louisiana', ME: 'maine', MD: 'maryland', MA: 'massachusetts', MI: 'michigan', MN: 'minnesota',
  MS: 'mississippi', MO: 'missouri', MT: 'montana', NE: 'nebraska', NV: 'nevada', NH: 'new hampshire', NJ: 'new jersey',
  NM: 'new mexico', NY: 'new york', NC: 'north carolina', ND: 'north dakota', OH: 'ohio', OK: 'oklahoma', OR: 'oregon',
  PA: 'pennsylvania', RI: 'rhode island', SC: 'south carolina', SD: 'south dakota', TN: 'tennessee', TX: 'texas', UT: 'utah',
  VT: 'vermont', VA: 'virginia', WA: 'washington', WV: 'west virginia', WI: 'wisconsin', WY: 'wyoming', PR: 'puerto rico',
};
const STATE_BY_NAME = Object.fromEntries(Object.entries(STATES).map(([abbr, name]) => [name, abbr]));

export const NATIONAL = { code: '0000000', name: 'United States' };

// ---- Lookups (read live, kept for a day in a warm instance) ----------------

const memo = new Map();
async function cached(key, load) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < LOOKUP_TTL) return hit.value;
  const value = await load();
  memo.set(key, { at: Date.now(), value });
  return value;
}
export function clearLookupCache() { memo.clear(); }

async function getText(fetchImpl, url) {
  const res = await fetchImpl(url, { headers: { 'user-agent': UA } });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.text();
}

/** BLS OEWS areas: metros and nonmetro areas, with the states their names carry. */
export function parseAreas(text) {
  const areas = [];
  for (const line of text.split(/\r?\n/).slice(1)) {
    const [stateCode, code, type, name] = line.split('\t');
    if (!/^\d{7}$/.test(code ?? '') || type !== 'M' || !name) continue;
    const comma = name.lastIndexOf(', ');
    const states = comma > 0 ? name.slice(comma + 2).split('-').filter(s => STATES[s]) : [];
    const cities = comma > 0 ? name.slice(0, comma).split('-').map(c => c.trim().toLowerCase()) : [];
    // Nonmetro areas name their state in full ("Balance of Oregon nonmetropolitan area").
    const fullState = Object.keys(STATE_BY_NAME).find(s => name.toLowerCase().includes(`of ${s} `) || name.toLowerCase().startsWith(`${s} `));
    areas.push({ code, name: name.trim(), stateCode, states: states.length ? states : fullState ? [STATE_BY_NAME[fullState]] : [], cities });
  }
  return areas;
}

/** Detailed BLS occupations (6-digit SOC, not a group). */
export function parseOccupations(text) {
  const out = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^(\d{6})\t([^\t]+)\t/);
    if (m && !m[1].endsWith('0')) out.set(m[1], m[2].trim());
  }
  return out;
}

// Seniority words say how senior, not what the job is.
const STOP = new Set(['of', 'the', 'and', 'for', 'a', 'an', 'to', 'in', 'at', 'with', 'or', 'i', 'ii', 'iii', 'iv', 'senior', 'junior', 'principal']);
const ABBR = { sr: 'senior', jr: 'junior', mgr: 'manager', eng: 'engineer', engr: 'engineer', tech: 'technician', spec: 'specialist', admin: 'administrator', coord: 'coordinator', rep: 'representative', assoc: 'associate', dir: 'director' };
/** Lower case, no punctuation, common abbreviations spelled out, plural engineers = engineer. */
export function tokens(title) {
  return String(title).toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean)
    .map(t => ABBR[t] ?? t).filter(t => !STOP.has(t))
    .map(t => (t.length > 4 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t));
}
export const titleKey = title => tokens(title).join(' ');

/** O*NET alternate titles → one index of titles per 6-digit SOC. */
export function buildTitleIndex(text, occupations) {
  const docs = [];
  for (const line of text.split(/\r?\n/).slice(1)) {
    const [onet, title] = line.split('\t');
    const soc = (onet ?? '').replace(/[-.]/g, '').slice(0, 6);
    if (!/^\d{6}$/.test(soc) || !title || !occupations.has(soc)) continue;
    docs.push({ soc, key: titleKey(title), toks: tokens(title) });
  }
  // BLS's own names count as titles too.
  for (const [soc, name] of occupations) docs.push({ soc, key: titleKey(name), toks: tokens(name) });
  const df = new Map();
  for (const d of docs) for (const t of new Set(d.toks)) df.set(t, (df.get(t) ?? 0) + 1);
  const idf = t => Math.log(1 + docs.length / (df.get(t) ?? 1));
  for (const d of docs) d.norm = Math.sqrt(d.toks.reduce((s, t) => s + idf(t) ** 2, 0)) || 1;
  return { docs, idf };
}

/**
 * Occupations for a job title, best first. The title's last word names the
 * job ("build cell engineer" is an engineer), so a listed title must share
 * it whenever any listed title has it. A SOC scores by its closest listed
 * title (an exact listed title scores 1); ties go to the SOC with more listed
 * titles holding every typed word, then more holding any.
 */
export function matchOccupation(index, occupations, title, limit = 8) {
  const q = tokens(title);
  if (q.length === 0) return [];
  const key = q.join(' ');
  const head = q[q.length - 1];
  const headKnown = index.docs.some(d => d.toks.includes(head));
  const qn = Math.sqrt(q.reduce((s, t) => s + index.idf(t) ** 2, 0)) || 1;
  const best = new Map();
  for (const d of index.docs) {
    if (headKnown && !d.toks.includes(head)) continue;
    let dot = 0;
    for (const t of q) if (d.toks.includes(t)) dot += index.idf(t) ** 2;
    if (dot <= 0) continue;
    const score = d.key === key ? 1 : dot / (d.norm * qn);
    const seen = best.get(d.soc) ?? { score: 0, all: 0, support: 0 };
    best.set(d.soc, { score: Math.max(seen.score, score), all: seen.all + (q.every(t => d.toks.includes(t)) ? 1 : 0), support: seen.support + score });
  }
  return [...best.entries()]
    .sort((a, b) => b[1].score - a[1].score || b[1].all - a[1].all || b[1].support - a[1].support || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([code, s]) => ({ code, name: occupations.get(code), exact: s.score === 1 }));
}

/** An office's metro by the metro's own name; remote is the whole country; otherwise the state's areas to pick from. */
export function matchPlace(areas, office) {
  const text = String(office ?? '').trim();
  if (!text) return { match: null, options: [] };
  if (/\bremote\b/i.test(text)) return { match: { ...NATIONAL, national: true }, options: [] };
  const m = text.match(/^(.*?),\s*([A-Za-z]{2})\b/);
  const city = (m ? m[1] : text).trim().toLowerCase();
  const state = m ? m[2].toUpperCase() : null;
  const inState = state ? areas.filter(a => a.states.includes(state)) : [];
  const hit = inState.find(a => a.cities.includes(city));
  return {
    match: hit ? { code: hit.code, name: hit.name } : null,
    options: inState.map(a => ({ code: a.code, name: a.name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export async function loadLookups(fetchImpl, env = {}) {
  const onet = env.ONET_DB_VERSION || '30_2';
  return cached(`lookups:${onet}`, async () => {
    const [areaText, occText, altText] = await Promise.all([
      getText(fetchImpl, 'https://download.bls.gov/pub/time.series/oe/oe.area'),
      getText(fetchImpl, 'https://download.bls.gov/pub/time.series/oe/oe.occupation'),
      getText(fetchImpl, `https://www.onetcenter.org/dl_files/database/db_${onet}_text/Alternate%20Titles.txt`),
    ]);
    const occupations = parseOccupations(occText);
    return { areas: parseAreas(areaText), occupations, titles: buildTitleIndex(altText, occupations), onetVersion: onet.replace('_', '.') };
  });
}

// ---- BLS figures ---------------------------------------------------------

const DATATYPES = { employment: '01', medianWage: '13', locationQuotient: '17' };
const seriesId = (areaCode, soc, datatype) => `${areaCode === NATIONAL.code ? 'OEUN' : 'OEUM'}${areaCode}000000${soc}${datatype}`;

/** Employment, median annual wage and location quotient for the area, with the national employment and median beside them. */
export async function fetchBls(fetchImpl, env, areaCode, soc) {
  const local = areaCode !== NATIONAL.code;
  const wanted = {
    national: { employment: seriesId(NATIONAL.code, soc, DATATYPES.employment), medianWage: seriesId(NATIONAL.code, soc, DATATYPES.medianWage) },
    ...(local ? { area: { employment: seriesId(areaCode, soc, DATATYPES.employment), medianWage: seriesId(areaCode, soc, DATATYPES.medianWage), locationQuotient: seriesId(areaCode, soc, DATATYPES.locationQuotient) } } : {}),
  };
  const ids = Object.values(wanted).flatMap(Object.values);
  const key = env.BLS_API_KEY;
  const res = await fetchImpl(`https://api.bls.gov/publicAPI/${key ? 'v2' : 'v1'}/timeseries/data/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': UA },
    body: JSON.stringify(key ? { seriesid: ids, registrationkey: key } : { seriesid: ids }),
  });
  if (!res.ok) throw new Error(`BLS answered ${res.status}`);
  const body = await res.json();
  if (body.status !== 'REQUEST_SUCCEEDED') throw new Error(`BLS: ${(body.message ?? []).join(' ') || body.status}`);
  const latest = new Map();
  let year = null;
  for (const s of body.Results?.series ?? []) {
    const point = (s.data ?? []).find(p => p.latest === 'true') ?? s.data?.[0];
    if (!point) continue;
    const value = Number(String(point.value).replace(/,/g, ''));
    // BLS marks suppressed or unreliable cells with symbols ("-", "*", "#"): not a number, not published.
    latest.set(s.seriesID, Number.isFinite(value) ? value : null);
    if (point.year) year = Math.max(year ?? 0, Number(point.year));
  }
  const read = group => Object.fromEntries(Object.entries(group).map(([k, id]) => [k, latest.has(id) ? latest.get(id) : null]));
  return { year, national: read(wanted.national), area: local ? read(wanted.area) : null };
}

// ---- People Data Labs pool count -----------------------------------------

/** The metro as PDL names it ("eugene, oregon"): the area's first city and its state, spelled out. */
export function pdlMetro(area) {
  if (!area || area.code === NATIONAL.code) return null;
  const comma = area.name.lastIndexOf(', ');
  if (comma < 0) return null;
  const city = area.name.slice(0, comma).split('-')[0].trim().toLowerCase();
  const state = STATES[area.name.slice(comma + 2).split('-')[0]];
  return city && state ? `${city}, ${state}` : null;
}

/** How many people hold the title now, in the metro (or the country). One record is billed and dropped unread. */
export async function fetchPdlCount(fetchImpl, env, title, metro) {
  const must = [{ match_phrase: { job_title: String(title).toLowerCase() } }];
  must.push(metro ? { term: { location_metro: metro } } : { term: { location_country: 'united states' } });
  const res = await fetchImpl('https://api.peopledatalabs.com/v5/person/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': env.PDL_API_KEY },
    body: JSON.stringify({ query: { bool: { must } }, size: 1 }),
  });
  // A search that matches nobody answers 404 with total 0.
  if (res.status === 404) return { total: 0 };
  if (!res.ok) throw new Error(`People Data Labs answered ${res.status}`);
  const body = await res.json();
  const total = Number(body.total);
  if (!Number.isFinite(total)) throw new Error('People Data Labs gave no total');
  return { total };
}

// ---- The whole answer ------------------------------------------------------

const fresh = (row, now) => row && now - new Date(row.fetched_at).getTime() < CACHE_TTL_DAYS * DAY;

/**
 * One role and place: the occupation and metro used (and how each was
 * chosen), the BLS figures, and the PDL count when it is available.
 * `db` is a user-scoped Supabase client (RLS applies); `admin` lets a pick
 * be saved as the organization's.
 */
export async function talentMarket({ db, fetch: fetchImpl, env, now = Date.now(), log = () => {} }, input) {
  const { organizationId, title, office, areaCode, soc, save } = input;
  const lookups = await loadLookups(fetchImpl, env);
  const tKey = titleKey(title ?? '');
  const officeKey = String(office ?? '').trim();

  const { data: choices } = await db.from('talent_market_choices').select('kind,key,code,name').eq('organization_id', organizationId)
    .in('key', [tKey, officeKey].filter(Boolean));
  const saved = kind => (choices ?? []).find(c => c.kind === kind && c.key === (kind === 'place' ? officeKey : tKey));

  // Occupation: the one asked for, else the organization's pick, else the best match.
  const matches = tKey ? matchOccupation(lookups.titles, lookups.occupations, title) : [];
  let occupation = null;
  if (soc && lookups.occupations.has(soc)) occupation = { code: soc, name: lookups.occupations.get(soc), how: 'picked' };
  else if (saved('occupation')) occupation = { code: saved('occupation').code, name: saved('occupation').name, how: 'saved' };
  else if (matches[0]) occupation = { code: matches[0].code, name: matches[0].name, how: matches[0].exact ? 'listed' : 'closest' };

  // Place: the one asked for, else the organization's pick, else the metro named like the office.
  const placeMatch = matchPlace(lookups.areas, officeKey);
  const areaName = code => (code === NATIONAL.code ? NATIONAL.name : lookups.areas.find(a => a.code === code)?.name);
  let place = null;
  if (areaCode && areaName(areaCode)) place = { code: areaCode, name: areaName(areaCode), how: 'picked' };
  else if (saved('place')) place = { code: saved('place').code, name: saved('place').name, how: 'saved' };
  else if (placeMatch.match) place = { code: placeMatch.match.code, name: placeMatch.match.name, how: placeMatch.match.national ? 'remote' : 'named' };

  if (save) {
    const rows = [];
    if (soc && occupation?.how === 'picked' && tKey) rows.push({ kind: 'occupation', key: tKey, code: occupation.code, name: occupation.name });
    if (areaCode && place?.how === 'picked' && officeKey) rows.push({ kind: 'place', key: officeKey, code: place.code, name: place.name });
    if (rows.length) {
      const { error } = await db.from('talent_market_choices').upsert(rows.map(r => ({ ...r, organization_id: organizationId, updated_by: input.userId, updated_at: new Date(now).toISOString() })));
      if (error) log(`choice not saved: ${error.message}`);
    }
  }

  const answer = {
    occupation: occupation ? { ...occupation, options: matches.map(({ code, name }) => ({ code, name })) } : null,
    place: { office: officeKey || null, ...(place ?? { code: null, name: null, how: null }), options: placeMatch.options },
    bls: null,
    pdl: null,
    sources: { onet: lookups.onetVersion },
  };
  if (!occupation) { answer.bls = { status: 'no_occupation' }; answer.pdl = { status: 'no_occupation' }; return answer; }
  const area = place ?? { ...NATIONAL };

  // BLS, through the organization's cache.
  const blsKey = `${area.code}|${occupation.code}`;
  const { data: blsRow } = await db.from('talent_market_cache').select('result,fetched_at').eq('organization_id', organizationId).eq('source', 'bls').eq('query_key', blsKey).maybeSingle();
  if (fresh(blsRow, now)) answer.bls = { status: 'ready', ...blsRow.result, fetchedAt: blsRow.fetched_at };
  else {
    try {
      const result = await fetchBls(fetchImpl, env, area.code, occupation.code);
      await db.from('talent_market_cache').upsert({ organization_id: organizationId, source: 'bls', query_key: blsKey, result, fetched_at: new Date(now).toISOString() });
      answer.bls = { status: 'ready', ...result, fetchedAt: new Date(now).toISOString() };
    } catch (e) {
      log(`bls ${e.message}`);
      const reason = /threshold/i.test(e.message) ? "BLS's daily limit for this server is used up. It resets tomorrow." : 'BLS did not answer. Try again later.';
      answer.bls = blsRow ? { status: 'ready', ...blsRow.result, fetchedAt: blsRow.fetched_at, stale: true } : { status: 'error', reason };
    }
  }
  answer.bls.placeIsNational = area.code === NATIONAL.code;

  // People Data Labs, through the cache and the monthly credit cap.
  const metro = pdlMetro(area);
  const pdlKey = `${tKey}|${metro ?? 'us'}`;
  const pdlAsked = { title: String(title).trim(), where: metro ? area.name : NATIONAL.name };
  if (!env.PDL_API_KEY) answer.pdl = { status: 'not_configured', ...pdlAsked };
  else if (env.PDL_ENABLED !== '1') answer.pdl = { status: 'not_enabled', ...pdlAsked };
  else if (!tKey) answer.pdl = { status: 'no_title', ...pdlAsked };
  else {
    const { data: pdlRow } = await db.from('talent_market_cache').select('result,fetched_at').eq('organization_id', organizationId).eq('source', 'pdl').eq('query_key', pdlKey).maybeSingle();
    if (fresh(pdlRow, now)) answer.pdl = { status: 'ready', ...pdlAsked, total: pdlRow.result.total, fetchedAt: pdlRow.fetched_at };
    else {
      const { data: allowed } = await db.rpc('claim_pdl_credit', { p_organization_id: organizationId });
      // The claim also refuses someone outside the organization (a staff visitor): say that, not "used up".
      const member = allowed === true || (await db.rpc('is_org_member', { org_id: organizationId })).data === true;
      if (allowed !== true) answer.pdl = pdlRow ? { status: 'ready', ...pdlAsked, total: pdlRow.result.total, fetchedAt: pdlRow.fetched_at, stale: true } : { status: member ? 'cap_reached' : 'members_only', ...pdlAsked };
      else {
        try {
          const { total } = await fetchPdlCount(fetchImpl, env, title, metro);
          // A zero may be a search that missed, not an empty market: shown, never kept for a month.
          if (total > 0) await db.from('talent_market_cache').upsert({ organization_id: organizationId, source: 'pdl', query_key: pdlKey, result: { total }, fetched_at: new Date(now).toISOString() });
          answer.pdl = { status: 'ready', ...pdlAsked, total, fetchedAt: new Date(now).toISOString() };
        } catch (e) {
          log(`pdl ${e.message}`);
          answer.pdl = { status: 'error', ...pdlAsked, reason: 'People Data Labs did not answer. Try again later.' };
        }
      }
    }
  }
  return answer;
}
