import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { SettingsTabV2 } from '../SettingsTabV2';

let mockCanManage = false;
jest.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ canManageMembers: mockCanManage }),
}));
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { isLoading: false, dataStore: { config: {} } }, importCSVs: jest.fn() }),
}));
// Admin-only views are heavy; a stub proves which branch rendered.
jest.mock('../SlaSettingsTabV2', () => ({ SlaSettingsTabV2: () => <div>SLA FORM</div> }));
jest.mock('../AiSettingsTabV2', () => ({ AiSettingsTabV2: () => <div>AI FORM</div> }));
jest.mock('../DataMaskingSettingsV2', () => ({ DataMaskingSettingsV2: () => <div>MASKING FORM</div> }));
jest.mock('../OrgSettingsTabV2', () => ({ OrgSettingsTabV2: () => <div>ORG FORM</div> }));
jest.mock('../OrgStructureSettings', () => ({ OrgStructureSettings: () => <div>ORG STRUCTURE FORM</div> }));
jest.mock('../PipelineBenchmarksTab', () => ({ PipelineBenchmarksTab: () => <div>BENCH FORM</div> }));
jest.mock('../PrivacyPolicyTab', () => ({ PrivacyPolicyTab: () => <div>PRIVACY</div>, PRIVACY_POLICY_UPDATED: 'September 2026' }));
jest.mock('../StageMappingSettingsV2', () => ({ StageMappingSettingsV2: () => <div>STAGE FORM</div> }));
jest.mock('../StatusMappingSettingsV2', () => ({ StatusMappingSettingsV2: () => <div>STATUS FORM</div> }));
jest.mock('../ColumnMappingSettingsV2', () => ({ ColumnMappingSettingsV2: () => <div>COLUMN FORM</div> }));
jest.mock('../PilotAnalyticsV2', () => ({ PilotAnalyticsV2: () => <div>ANALYTICS</div> }));
jest.mock('../ConnectedAppsSettings', () => ({ ConnectedAppsSettings: () => <div>CONNECTED FORM</div> }));
jest.mock('../GreenhouseIntegrationSettings', () => ({ GreenhouseIntegrationSettings: () => <div>GH FORM</div> }));
jest.mock('../CountingRulesSettings', () => ({ CountingRulesSettings: () => <div>COUNTING RULES</div> }));
jest.mock('../../CSVUpload', () => ({ CSVUpload: () => <div>IMPORT FORM</div> }));

const rail = () => screen.getByRole('navigation', { name: 'Settings' });

describe('SettingsTabV2 by role', () => {
  it('is one page with a settings rail: every area and every setting in it, the open one marked', () => {
    mockCanManage = true;
    const onSubViewChange = jest.fn();
    render(<SettingsTabV2 defaultSubView="sla-settings" onSubViewChange={onSubViewChange} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeTruthy();
    for (const area of ['Connections', 'How we count', 'Workspace', 'Privacy', 'File import (CSV)']) {
      expect(within(rail()).getByText(area)).toBeTruthy();
    }
    expect(within(rail()).getByRole('button', { name: 'Response targets' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('heading', { level: 2, name: 'Response targets' })).toBeTruthy();
    expect(screen.getByText('SLA FORM')).toBeTruthy();

    fireEvent.click(within(rail()).getByRole('button', { name: 'Pipeline targets' }));
    expect(onSubViewChange).toHaveBeenCalledWith('pipeline-benchmarks');
    expect(screen.getByText('BENCH FORM')).toBeTruthy();
    expect(within(rail()).getByRole('button', { name: 'Pipeline targets' }).getAttribute('aria-current')).toBe('page');
    expect(within(rail()).getByRole('button', { name: 'Response targets' }).getAttribute('aria-current')).toBeNull();
  });

  it('lists all nineteen settings for an admin, with a picker in its place on a phone', () => {
    mockCanManage = true;
    render(<SettingsTabV2 defaultSubView="data-import" />);
    expect(within(rail()).getAllByRole('button')).toHaveLength(19);
    // Below lg the rail folds into one grouped picker.
    expect(screen.getByRole('combobox', { name: 'Settings page' }).textContent).toContain('Import');
  });

  it('groups the entries by job, every entry and route kept', () => {
    mockCanManage = true;
    render(<SettingsTabV2 defaultSubView="data-import" />);
    expect(within(rail()).getAllByRole('button').map(b => b.textContent)).toEqual([
      'Greenhouse', 'Juicebox', 'Interview recordings', 'Connected apps', 'AI assistance',
      'Counting rules', 'Stage mapping', 'Interview steps', 'Response targets', 'Pipeline targets',
      'Organization and access', 'Org structure', 'Usage analytics', 'Weekly email',
      'Data masking', 'Privacy policy',
      'Import recruiting data', 'Column mapping', 'Status mapping',
    ]);
  });

  it('opens the counting rules page under How we count', () => {
    mockCanManage = true;
    render(<SettingsTabV2 defaultSubView="counting-rules" />);
    expect(screen.getByRole('heading', { level: 2, name: 'Counting rules' })).toBeTruthy();
    expect(screen.getByText('COUNTING RULES')).toBeTruthy();
  });

  it('says Connected or Not connected beside the integrations once the state is known', () => {
    mockCanManage = true;
    const { rerender } = render(<SettingsTabV2 defaultSubView="data-import" connectors={{ greenhouse: true, juicebox: false }} />);
    expect(within(rail()).getByRole('button', { name: 'Greenhouse Connected' })).toBeTruthy();
    expect(within(rail()).getByRole('button', { name: 'Juicebox Not connected' })).toBeTruthy();
    rerender(<SettingsTabV2 defaultSubView="data-import" connectors={{ greenhouse: null, juicebox: null }} />);
    expect(within(rail()).getByRole('button', { name: 'Greenhouse' })).toBeTruthy();
    expect(within(rail()).getByRole('button', { name: 'Juicebox' })).toBeTruthy();
  });

  it('never cuts a connector name: its state is a dot with the words for screen readers', () => {
    mockCanManage = true;
    render(<SettingsTabV2 defaultSubView="data-import" connectors={{ greenhouse: true, juicebox: false }} />);
    const greenhouse = within(rail()).getByRole('button', { name: 'Greenhouse Connected' });
    expect(within(greenhouse).getByText('Greenhouse').className).not.toContain('truncate');
    const dot = greenhouse.querySelector('[aria-hidden="true"].rounded-full') as HTMLElement;
    expect(dot.className).toContain('bg-success');
    expect(within(greenhouse).getByText('Connected').className).toContain('sr-only');
    const juicebox = within(rail()).getByRole('button', { name: 'Juicebox Not connected' });
    const offDot = juicebox.querySelector('[aria-hidden="true"].rounded-full') as HTMLElement;
    expect(offDot.className).toContain('border');
    expect(offDot.className).not.toContain('bg-success');
    // Words are not printed beside the name.
    expect(greenhouse.textContent).toBe('GreenhouseConnected');
  });

  it('opens Data on its import page', () => {
    mockCanManage = true;
    const onSubViewChange = jest.fn();
    render(<SettingsTabV2 defaultSubView="sla-settings" onSubViewChange={onSubViewChange} />);
    fireEvent.click(within(rail()).getByRole('button', { name: 'Import recruiting data' }));
    expect(onSubViewChange).toHaveBeenCalledWith('data-import');
    expect(screen.getByText('IMPORT FORM')).toBeTruthy();
  });

  it('shows a member only the privacy pages, their own connected apps and their weekly email', () => {
    mockCanManage = false;
    render(<SettingsTabV2 defaultSubView="data-masking" />);
    expect(within(rail()).getAllByRole('button').map(b => b.textContent)).toEqual(['Connected apps', 'Weekly email', 'Data masking', 'Privacy policy']);
    // Connections holds only their own connected apps; no admin pages.
    expect(within(rail()).queryByRole('button', { name: 'Organization and access' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'AI' })).toBeNull();
    // Four pages fold into a pill group on a phone, not a list.
    expect(screen.getByRole('group', { name: 'Settings page' })).toBeTruthy();
  });

  it('dates the privacy policy in the page header, not inside the document', () => {
    mockCanManage = false;
    render(<SettingsTabV2 defaultSubView="privacy" />);
    expect(screen.getByRole('heading', { level: 2, name: 'Privacy policy' })).toBeTruthy();
    expect(screen.getByText(/Last updated September 2026/)).toBeTruthy();
  });

  it('lets an admin open the SLA settings', () => {
    mockCanManage = true;
    render(<SettingsTabV2 defaultSubView="sla-settings" />);
    expect(screen.getByText('SLA FORM')).toBeTruthy();
  });

  it('tells a member that admins manage the SLA settings', () => {
    mockCanManage = false;
    render(<SettingsTabV2 defaultSubView="sla-settings" />);
    expect(screen.getByText('Admins manage these settings')).toBeTruthy();
    expect(screen.queryByText('SLA FORM')).toBeNull();
  });

  it('keeps a member\'s own data masking view', () => {
    mockCanManage = false;
    render(<SettingsTabV2 defaultSubView="data-masking" />);
    expect(screen.getByText('MASKING FORM')).toBeTruthy();
  });

  it('blocks a member from AI settings and the import', () => {
    mockCanManage = false;
    const { rerender } = render(<SettingsTabV2 defaultSubView="ai-settings" />);
    expect(screen.queryByText('AI FORM')).toBeNull();
    rerender(<SettingsTabV2 defaultSubView="data-import" />);
    expect(screen.queryByText('IMPORT FORM')).toBeNull();
    expect(screen.getByText('Admins manage these settings')).toBeTruthy();
  });
});

describe('SettingsTabV2 headings on a phone', () => {
  it('keeps the Settings title and the section heading for screen readers where the app bar and the picker already name them', () => {
    mockCanManage = true;
    render(<SettingsTabV2 defaultSubView="sla-settings" />);
    const title = screen.getByRole('heading', { level: 1, name: 'Settings' });
    expect(title.className.split(/\s+/)).toContain('max-md:sr-only');
    const section = screen.getByRole('heading', { level: 2, name: 'Response targets' });
    expect(section.className.split(/\s+/)).toContain('max-lg:sr-only');
  });
});
