/**
 * OfficeTimeZoneSettings lists every office the roles name, each on the zone
 * its name gives, and saves only an admin's changes into config.officeTimeZones.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { OfficeTimeZoneSettings } from '../OfficeTimeZoneSettings';

const mockUpdateConfig = jest.fn();
const requisitions = [
  { req_id: 'r1', raw_data: { offices: ['Lakeside, OR'] }, location_city: null },
  { req_id: 'r2', raw_data: { offices: ['Lakeside, OR'] }, location_city: null },
  { req_id: 'r3', raw_data: { offices: ['Riverton, OH'] }, location_city: null },
  { req_id: 'r4', raw_data: { offices: ['USA - Remote'] }, location_city: null },
];
let mockConfig: Record<string, unknown> = {};
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { config: mockConfig, requisitions } }, updateConfig: (...a: any[]) => mockUpdateConfig(...a) }),
}));

beforeEach(() => {
  mockConfig = { timezone: 'America/Los_Angeles', officeTimeZones: { 'Old Office, TX': 'America/Denver' } };
  // As the dashboard does, a saved config becomes the one in context.
  mockUpdateConfig.mockReset().mockImplementation(async (config: Record<string, unknown>) => { mockConfig = config; return { saved: true }; });
});

describe('OfficeTimeZoneSettings', () => {
  it("starts each office on its name's zone, most-used first", () => {
    render(<OfficeTimeZoneSettings orgId="org-1" canEdit />);
    const pickers = screen.getAllByRole('combobox');
    expect(pickers.map(p => p.textContent)).toEqual([
      expect.stringContaining('Pacific (America/Los_Angeles)'),
      expect.stringContaining('Eastern (America/New_York)'),
      expect.stringContaining('Company time zone (America/Los_Angeles)'),
    ]);
    expect(screen.getByText('2 roles · read from the office name')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it("saves only the office an admin changed, keeping earlier choices", async () => {
    render(<OfficeTimeZoneSettings orgId="org-1" canEdit />);
    fireEvent.click(screen.getAllByRole('combobox')[1]);
    fireEvent.click(screen.getByRole('option', { name: 'Central (America/Chicago)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mockUpdateConfig).toHaveBeenCalledWith({
      timezone: 'America/Los_Angeles',
      officeTimeZones: { 'Old Office, TX': 'America/Denver', 'Riverton, OH': 'America/Chicago' },
    }));
    await screen.findByText('Office time zones saved');
  });
});
