/**
 * Settings on a phone: the shell's Settings strip and its "All N" list move
 * between settings pages, so the page draws no picker of its own above the
 * content. 768px and up keep the picker (below lg) and the rail. At every
 * width the page's heading carries a "?" and no line under it: the "?" opens
 * the page's Help article, whose first paragraph is what the page is for, in a
 * sheet over the page, which stays mounted under it.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { SettingsTabV2 } from '../SettingsTabV2';

let mockPhone = true;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone, default: () => mockPhone }));

let mockCanManage = true;
jest.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ canManageMembers: mockCanManage }),
}));
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { isLoading: false, dataStore: { config: {} } }, importCSVs: jest.fn() }),
}));
// The views are heavy; stubs prove which page rendered (as in SettingsTabV2.roles).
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

describe('SettingsTabV2 on a phone', () => {
  beforeEach(() => { mockPhone = true; });

  it('draws no page picker for an admin: the strip under the app bar moves between pages', () => {
    mockCanManage = true;
    render(<SettingsTabV2 defaultSubView="sla-settings" connectors={{ greenhouse: true, juicebox: false }} />);
    expect(screen.queryByRole('combobox', { name: 'Settings page' })).toBeNull();
    expect(screen.queryByText('Settings page')).toBeNull();
    // The page itself is unchanged: its heading (for screen readers) and its content.
    expect(screen.getByRole('heading', { level: 2, name: 'Response targets' })).toBeTruthy();
    expect(screen.getByText('SLA FORM')).toBeTruthy();
  });

  it("draws no pill group for a member's three pages either", () => {
    mockCanManage = false;
    render(<SettingsTabV2 defaultSubView="data-masking" />);
    expect(screen.queryByRole('group', { name: 'Settings page' })).toBeNull();
    expect(screen.getByText('MASKING FORM')).toBeTruthy();
  });

  it('keeps the picker from 768px up, and the "?"', () => {
    mockPhone = false;
    mockCanManage = true;
    render(<SettingsTabV2 defaultSubView="sla-settings" />);
    expect(screen.getByRole('combobox', { name: 'Settings page' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show help' })).toBeTruthy();
  });

  it.each([true, false])('the "?" opens that page\'s Help article in a sheet, over the page (phone: %s)', async (phone) => {
    mockPhone = phone;
    mockCanManage = true;
    render(<SettingsTabV2 defaultSubView="stage-mapping" />);
    // What the page is for is in the help, not a line on the page.
    expect(screen.queryByText(/translate your ATS stages into a consistent recruiting funnel/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
    const sheet = await screen.findByRole('dialog', { name: 'Stage mapping' });
    expect(within(sheet).getByText('Which ATS stage counts as which funnel stage?')).toBeTruthy();
    expect(within(sheet).getByText(/translate your ATS stages into a consistent recruiting funnel/)).toBeTruthy();
    expect(within(sheet).getByText(/Match by name replaces every mapping with a keyword guess/)).toBeTruthy();
    // The page is still there under the sheet: nothing unsaved is lost.
    expect(screen.getByText('STAGE FORM')).toBeTruthy();
  });

  it('says no tagline under Settings', () => {
    mockPhone = false;
    mockCanManage = true;
    render(<SettingsTabV2 defaultSubView="sla-settings" />);
    expect(screen.queryByText(/Connect your data, set team targets/)).toBeNull();
    expect(screen.queryByText(/Set the response times used to flag delays/)).toBeNull();
  });

  it('gives a member their own pages\' help, and none on a page only admins manage', () => {
    mockCanManage = false;
    const { unmount } = render(<SettingsTabV2 defaultSubView="data-masking" />);
    expect(screen.getByRole('button', { name: 'Show help' })).toBeTruthy();
    unmount();
    render(<SettingsTabV2 defaultSubView="sla-settings" />);
    expect(screen.getByText('Admins manage these settings')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show help' })).toBeNull();
  });
});
