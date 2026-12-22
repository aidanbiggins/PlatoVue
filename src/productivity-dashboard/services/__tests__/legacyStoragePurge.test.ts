import { LEGACY_PURGE_MARKER, purgeLegacyLocalStorage } from '../legacyStoragePurge';

beforeEach(() => localStorage.clear());

describe('purgeLegacyLocalStorage', () => {
  it('removes every storage family that could hold a name, once, and marks it done', () => {
    localStorage.setItem('platovue_import_diagnostics:org-1', '{"sampleValues":["Zelda Fixture"]}');
    localStorage.setItem('platovue_ask_cache', '[]');
    localStorage.setItem('platovue_manual_actions_org-1', '[]');
    localStorage.setItem('platovue_action_states_org-1', '{}');
    localStorage.setItem('platovue-current-org', 'org-1');
    expect(purgeLegacyLocalStorage()).toBe(4);
    expect(JSON.stringify(localStorage)).not.toContain('Zelda Fixture');
    expect(localStorage.getItem('platovue-current-org')).toBe('org-1');
    expect(localStorage.getItem(LEGACY_PURGE_MARKER)).toBeTruthy();
    localStorage.setItem('platovue_ask_cache', '[]');
    expect(purgeLegacyLocalStorage()).toBe(0);
    expect(purgeLegacyLocalStorage(true)).toBe(1);
  });

  it('keeps the per-member Mark done cache through sign-out', () => {
    const cache = '{"states":{"action_1":{"action_id":"action_1","status":"DONE","updated_at":"2026-12-21T00:00:00.000Z"}},"pending":{},"synced":true,"uploaded":true}';
    localStorage.setItem('platovue_action_marks:org-1:user-1', cache);
    localStorage.setItem('platovue_action_states_v1|cfg|build', '{}');
    purgeLegacyLocalStorage(true);
    expect(localStorage.getItem('platovue_action_marks:org-1:user-1')).toBe(cache);
    expect(localStorage.getItem('platovue_action_states_v1|cfg|build')).toBeNull();
  });
});
