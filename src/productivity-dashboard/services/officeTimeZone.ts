/**
 * officeTimeZone — the time zone an interview happened in, read from its
 * role's office (owner 2026-10-26: the calendar can show each interview at
 * the office's clock instead of the viewer's).
 *
 * Greenhouse records an office by name only ("Lakeside, OR"), never a time
 * zone. The zone is read from the state or country the name gives (a US
 * state's main zone; a country only when it has one zone), and an admin can
 * set any office's zone in Settings (DashboardConfig.officeTimeZones), which
 * always wins. A name that names no place ("USA - Remote"), a multi-zone
 * country, or a role whose offices sit in different zones has no office
 * zone: the caller uses the company's (DashboardConfig.timezone).
 */

import type { Requisition } from '../types/entities';

const PACIFIC = 'America/Los_Angeles';
const MOUNTAIN = 'America/Denver';
const CENTRAL = 'America/Chicago';
const EASTERN = 'America/New_York';

/** Each US state's postal code and name, and the zone most of it keeps. */
const US_STATES: Array<[string, string, string]> = [
  ['AL', 'Alabama', CENTRAL], ['AK', 'Alaska', 'America/Anchorage'], ['AZ', 'Arizona', 'America/Phoenix'],
  ['AR', 'Arkansas', CENTRAL], ['CA', 'California', PACIFIC], ['CO', 'Colorado', MOUNTAIN],
  ['CT', 'Connecticut', EASTERN], ['DE', 'Delaware', EASTERN], ['DC', 'District of Columbia', EASTERN],
  ['FL', 'Florida', EASTERN], ['GA', 'Georgia', EASTERN], ['HI', 'Hawaii', 'Pacific/Honolulu'],
  ['ID', 'Idaho', 'America/Boise'], ['IL', 'Illinois', CENTRAL], ['IN', 'Indiana', 'America/Indiana/Indianapolis'],
  ['IA', 'Iowa', CENTRAL], ['KS', 'Kansas', CENTRAL], ['KY', 'Kentucky', EASTERN],
  ['LA', 'Louisiana', CENTRAL], ['ME', 'Maine', EASTERN], ['MD', 'Maryland', EASTERN],
  ['MA', 'Massachusetts', EASTERN], ['MI', 'Michigan', 'America/Detroit'], ['MN', 'Minnesota', CENTRAL],
  ['MS', 'Mississippi', CENTRAL], ['MO', 'Missouri', CENTRAL], ['MT', 'Montana', MOUNTAIN],
  ['NE', 'Nebraska', CENTRAL], ['NV', 'Nevada', PACIFIC], ['NH', 'New Hampshire', EASTERN],
  ['NJ', 'New Jersey', EASTERN], ['NM', 'New Mexico', MOUNTAIN], ['NY', 'New York', EASTERN],
  ['NC', 'North Carolina', EASTERN], ['ND', 'North Dakota', CENTRAL], ['OH', 'Ohio', EASTERN],
  ['OK', 'Oklahoma', CENTRAL], ['OR', 'Oregon', PACIFIC], ['PA', 'Pennsylvania', EASTERN],
  ['RI', 'Rhode Island', EASTERN], ['SC', 'South Carolina', EASTERN], ['SD', 'South Dakota', CENTRAL],
  ['TN', 'Tennessee', CENTRAL], ['TX', 'Texas', CENTRAL], ['UT', 'Utah', MOUNTAIN],
  ['VT', 'Vermont', EASTERN], ['VA', 'Virginia', EASTERN], ['WA', 'Washington', PACIFIC],
  ['WV', 'West Virginia', EASTERN], ['WI', 'Wisconsin', CENTRAL], ['WY', 'Wyoming', MOUNTAIN],
  ['PR', 'Puerto Rico', 'America/Puerto_Rico'],
];

const STATE_BY_CODE = new Map(US_STATES.map(([code, , zone]) => [code, zone]));
// Georgia and Washington also name a country and a capital: by name they are
// not read; their postal codes still are.
const STATE_NAMES = US_STATES.filter(([code]) => code !== 'GA' && code !== 'WA' && code !== 'DC').map(([, name, zone]) => [name.toLowerCase(), zone] as const);

/** Countries that keep one time zone. Countries with several (Canada, Australia, Mexico, Brazil) are left out. */
const COUNTRIES: Array<[string[], string]> = [
  [['united kingdom', 'uk', 'england', 'scotland', 'wales', 'london'], 'Europe/London'],
  [['ireland'], 'Europe/Dublin'],
  [['germany'], 'Europe/Berlin'],
  [['france'], 'Europe/Paris'],
  [['netherlands'], 'Europe/Amsterdam'],
  [['belgium'], 'Europe/Brussels'],
  [['switzerland'], 'Europe/Zurich'],
  [['austria'], 'Europe/Vienna'],
  [['italy'], 'Europe/Rome'],
  [['spain'], 'Europe/Madrid'],
  [['sweden'], 'Europe/Stockholm'],
  [['norway'], 'Europe/Oslo'],
  [['denmark'], 'Europe/Copenhagen'],
  [['finland'], 'Europe/Helsinki'],
  [['poland'], 'Europe/Warsaw'],
  [['israel'], 'Asia/Jerusalem'],
  [['india'], 'Asia/Kolkata'],
  [['singapore'], 'Asia/Singapore'],
  [['japan'], 'Asia/Tokyo'],
  [['korea', 'south korea'], 'Asia/Seoul'],
  [['china'], 'Asia/Shanghai'],
  [['hong kong'], 'Asia/Hong_Kong'],
  [['taiwan'], 'Asia/Taipei'],
  [['philippines'], 'Asia/Manila'],
];

const hasWord = (text: string, word: string) => new RegExp(`(^|[^a-z])${word.replace(/ /g, '\\s+')}($|[^a-z])`).test(text);

/** The zone an office's name points to, or null when it names no single-zone place. */
export function suggestOfficeTimeZone(office: string): string | null {
  const name = office.trim();
  if (!name) return null;
  // "Lakeside, OR", "Austin, TX 78701"
  const code = /,\s*([A-Z]{2})(?:\s+\d{5}(?:-\d{4})?)?\s*$/.exec(name)?.[1];
  if (code && STATE_BY_CODE.has(code)) return STATE_BY_CODE.get(code)!;
  const lower = name.toLowerCase();
  for (const [state, zone] of STATE_NAMES) if (hasWord(lower, state)) return zone;
  for (const [names, zone] of COUNTRIES) if (names.some(n => hasWord(lower, n))) return zone;
  return null;
}

/** Whether `zone` is a time zone this browser knows. */
export function isKnownTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** An admin's choice that an office keeps the company's time zone (no office zone of its own). */
export const COMPANY_TIME_ZONE = 'company';

/** An office's zone: the admin's choice when set, else the one its name points to; null for the company's. */
export function officeTimeZone(office: string, overrides?: Readonly<Record<string, string>>): string | null {
  const chosen = overrides?.[office.trim()];
  if (chosen === COMPANY_TIME_ZONE) return null;
  if (chosen && isKnownTimeZone(chosen)) return chosen;
  return suggestOfficeTimeZone(office);
}

/** The office names a role lists, in the ATS's order; the one flattened onto the req when no list was kept. */
export function officeNamesOf(req: Pick<Requisition, 'raw_data' | 'location_city'>): string[] {
  const raw = req.raw_data as { offices?: unknown } | null | undefined;
  const list = raw && Array.isArray(raw.offices) ? raw.offices : null;
  const names = (list ?? []).map(o => (typeof o === 'string' ? o.trim() : '')).filter(Boolean);
  if (names.length) return names;
  const city = req.location_city?.trim();
  return city ? [city] : [];
}

/** A role's office zone: one zone every office shares; null when it lists none, an unknown one, or offices in different zones. */
export function reqTimeZone(req: Pick<Requisition, 'raw_data' | 'location_city'>, overrides?: Readonly<Record<string, string>>): string | null {
  const zones = new Set(officeNamesOf(req).map(office => officeTimeZone(office, overrides)));
  if (zones.size !== 1) return null;
  return [...zones][0];
}

/** Every office the loaded roles name, with how many roles name it, most first. */
export function officesInUse(reqs: ReadonlyArray<Pick<Requisition, 'raw_data' | 'location_city'>>): Array<{ office: string; roles: number }> {
  const counts = new Map<string, number>();
  for (const req of reqs) for (const office of new Set(officeNamesOf(req))) counts.set(office, (counts.get(office) ?? 0) + 1);
  return [...counts.entries()].map(([office, roles]) => ({ office, roles })).sort((a, b) => b.roles - a.roles || a.office.localeCompare(b.office));
}
