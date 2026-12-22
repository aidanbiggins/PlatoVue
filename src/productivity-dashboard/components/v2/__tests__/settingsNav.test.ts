import { settingsLandingFor, canOpenSettingsView, MEMBER_SETTINGS_IDS, settingsGroupsFor, settingsSubTabs, settingsConnectorStatus } from '../settingsNav';
import { pageQuestion } from '../pageMeta';

describe('settingsNav', () => {
  it('lands an admin on Import and a member on Data masking', () => {
    expect(settingsLandingFor(true)).toBe('data-import');
    expect(settingsLandingFor(false)).toBe('data-masking');
  });

  it('opens every settings page for an admin and only their own pages for a member', () => {
    expect(canOpenSettingsView('sla-settings', true)).toBe(true);
    expect(canOpenSettingsView('sla-settings', false)).toBe(false);
    expect(canOpenSettingsView('counting-rules', false)).toBe(false);
    for (const id of Array.from(MEMBER_SETTINGS_IDS)) expect(canOpenSettingsView(id as Parameters<typeof canOpenSettingsView>[0], false)).toBe(true);
  });

  it('keeps Interview recordings admin-only (its page and Help article have no member view)', () => {
    expect(canOpenSettingsView('interview-recordings-integration', true)).toBe(true);
    expect(canOpenSettingsView('interview-recordings-integration', false)).toBe(false);
  });

  it('marks Interview recordings connected once known, and says nothing while unknown', () => {
    const base = { greenhouse: null, juicebox: null };
    expect(settingsConnectorStatus('interview-recordings-integration', { ...base, interviewRecordings: true })).toBe('Connected');
    expect(settingsConnectorStatus('interview-recordings-integration', { ...base, interviewRecordings: false })).toBe('Not connected');
    expect(settingsConnectorStatus('interview-recordings-integration', { ...base, interviewRecordings: null })).toBeNull();
    expect(settingsConnectorStatus('interview-recordings-integration', base)).toBeNull();
  });
});

describe('the phone Settings strip', () => {
  it('lists what the rail lists for an admin, in its order, under its group names, each with its question', () => {
    const tabs = settingsSubTabs(true);
    const rail = settingsGroupsFor(true).flatMap(group => group.items.map(item => ({ id: item.id, label: item.label, group: group.label })));
    expect(tabs.map(({ id, label, group }) => ({ id, label, group }))).toEqual(rail);
    expect(tabs).toHaveLength(19);
    expect(tabs.map(tab => tab.group).filter((group, index, all) => all.indexOf(group) === index))
      .toEqual(['Connections', 'How we count', 'Workspace', 'Privacy', 'File import (CSV)']);
    for (const tab of tabs) expect(tab.description).toBe(pageQuestion(`settings:${tab.id}`));
  });

  it("gives a member only their own pages", () => {
    expect(settingsSubTabs(false).map(tab => tab.id)).toEqual(['connected-apps', 'weekly-email', 'data-masking', 'privacy']);
    for (const tab of settingsSubTabs(false)) expect(MEMBER_SETTINGS_IDS.has(tab.id)).toBe(true);
  });

  it('leaves out Interview steps when the data has no interviews, as the rail does', () => {
    expect(settingsSubTabs(true, true).map(tab => tab.id)).toContain('interview-steps');
    expect(settingsSubTabs(true, false).map(tab => tab.id)).not.toContain('interview-steps');
  });

  it('says whether Greenhouse and Juicebox are connected once known, and nothing while unknown', () => {
    const known = settingsSubTabs(true, true, { greenhouse: true, juicebox: false });
    expect(known.find(tab => tab.id === 'greenhouse-integration')?.status).toBe('Connected');
    expect(known.find(tab => tab.id === 'juicebox-integration')?.status).toBe('Not connected');
    expect(known.filter(tab => tab.status).map(tab => tab.id)).toEqual(['greenhouse-integration', 'juicebox-integration']);
    expect(settingsSubTabs(true, true, { greenhouse: null, juicebox: null }).some(tab => tab.status)).toBe(false);
    expect(settingsSubTabs(true).some(tab => tab.status)).toBe(false);
    expect(settingsConnectorStatus('ai-settings', { greenhouse: true, juicebox: true })).toBeNull();
  });
});
