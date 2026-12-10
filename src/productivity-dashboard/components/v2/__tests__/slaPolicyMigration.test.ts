/**
 * SLA policies — legacy global key migration.
 *
 * Before org scoping, SLA policies lived under a single unscoped key. The
 * scoped read fell back to that key for ANY org that had no scoped policies
 * of its own and never removed it, so one org's SLAs (and therefore its
 * breach counts on the Bottlenecks tab) leaked into every other org in the
 * same browser. The fallback now migrates once, into the org doing the read,
 * and deletes the global key; every other org starts from defaults.
 */

import { getSlaPolicies } from '../SlaSettingsTabV2';
import { DEFAULT_SLA_POLICIES } from '../../../types/slaTypes';

const LEGACY_KEY = 'platovue_sla_policies';
const scopedKey = (orgId: string) => `${LEGACY_KEY}_${orgId}`;

const legacyPolicies = [
  { stage_key: 'SCREEN', display_name: 'Legacy Screen', sla_hours: 12, owner_type: 'RECRUITER', enabled: true },
];

beforeEach(() => {
  localStorage.clear();
});

describe('getSlaPolicies legacy migration', () => {
  it.each([null, {}, [null], [{ ...legacyPolicies[0], sla_hours: -1 }], [legacyPolicies[0], legacyPolicies[0]]])('ignores malformed stored targets without migrating them into another organization', invalid => {
    const stored = JSON.stringify(invalid);
    localStorage.setItem(LEGACY_KEY, stored);
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(getSlaPolicies('org-1')).toEqual(DEFAULT_SLA_POLICIES);
      expect(localStorage.getItem(scopedKey('org-1'))).toBeNull();
      expect(localStorage.getItem(LEGACY_KEY)).toBe(stored);
    } finally { log.mockRestore(); }
  });

  it('keeps malformed shared targets from crashing the response-target editor', () => {
    expect(getSlaPolicies('org-1', { invalid: true } as any)).toEqual(DEFAULT_SLA_POLICIES);
  });

  it('adopts the legacy key for the reading org and deletes it', () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify(legacyPolicies));

    const policies = getSlaPolicies('org-1');

    expect(policies).toEqual(legacyPolicies);
    expect(JSON.parse(localStorage.getItem(scopedKey('org-1'))!)).toEqual(legacyPolicies);
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  it('migrates once — a second org gets defaults, not the first org policies', () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify(legacyPolicies));

    getSlaPolicies('org-1');
    const other = getSlaPolicies('org-2');

    expect(other).toEqual(DEFAULT_SLA_POLICIES);
    expect(localStorage.getItem(scopedKey('org-2'))).toBeNull();
  });

  it('leaves an org with its own scoped policies untouched', () => {
    const own = [{ stage_key: 'ONSITE', display_name: 'Own', sla_hours: 48, owner_type: 'HM', enabled: true }];
    localStorage.setItem(scopedKey('org-1'), JSON.stringify(own));
    localStorage.setItem(LEGACY_KEY, JSON.stringify(legacyPolicies));

    expect(getSlaPolicies('org-1')).toEqual(own);
    // Not this org's key to adopt — another org may still claim it.
    expect(localStorage.getItem(LEGACY_KEY)).not.toBeNull();
  });

  it('does not delete the legacy key when there is no org to migrate it into', () => {
    localStorage.setItem(LEGACY_KEY, JSON.stringify(legacyPolicies));

    expect(getSlaPolicies(null)).toEqual(legacyPolicies);
    expect(localStorage.getItem(LEGACY_KEY)).not.toBeNull();
  });

  it('falls back to defaults when nothing is stored', () => {
    expect(getSlaPolicies('org-9')).toEqual(DEFAULT_SLA_POLICIES);
  });
});
