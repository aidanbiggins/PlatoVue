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
});
