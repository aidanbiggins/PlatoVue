/**
 * TimezoneSettings writes config.timezone through the org config save path,
 * rejects a name Intl does not know, and is read-only without edit rights.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TimezoneSettings } from '../TimezoneSettings';

const mockUpdateConfig = jest.fn();
let mockTimezone: string | undefined;
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: { dataStore: { config: { dataWindowDays: 400, timezone: mockTimezone } } },
    updateConfig: (...a: any[]) => mockUpdateConfig(...a),
  }),
}));

const picker = () => screen.getByRole('combobox');
const choose = (label: string) => {
  fireEvent.click(picker());
  fireEvent.click(screen.getByRole('option', { name: label }));
};

beforeEach(() => {
  mockTimezone = undefined;
  mockUpdateConfig.mockReset().mockResolvedValue({ saved: true });
});

describe('TimezoneSettings', () => {
  it('shows UTC when unset, with the helper text', () => {
    render(<TimezoneSettings orgId="org-1" canEdit />);
    expect(picker().textContent).toContain('UTC');
    expect(screen.getByText(/Weeks in AI answers and server reports run Monday to Sunday in this timezone\. The dashboard itself uses your browser's clock\./)).toBeTruthy();
    // Nothing is unsaved, so there is no Save to press.
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('saves a curated zone into config.timezone beside the rest of the config', async () => {
    render(<TimezoneSettings orgId="org-1" canEdit />);
    choose('America/Los_Angeles');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mockUpdateConfig).toHaveBeenCalledWith({ dataWindowDays: 400, timezone: 'America/Los_Angeles' }));
    await screen.findByText('Timezone saved');
  });

  it('saves a valid free-text zone from Other…', async () => {
    render(<TimezoneSettings orgId="org-1" canEdit />);
    choose('Other…');
    fireEvent.change(screen.getByLabelText('Timezone name'), { target: { value: 'America/Phoenix' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mockUpdateConfig).toHaveBeenCalledWith({ dataWindowDays: 400, timezone: 'America/Phoenix' }));
  });

  it('rejects an invalid zone and does not save', async () => {
    render(<TimezoneSettings orgId="org-1" canEdit />);
    choose('Other…');
    fireEvent.change(screen.getByLabelText('Timezone name'), { target: { value: 'Mars/Olympus' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    // The bar says why it cannot save, and its Save is the quiet disabled one.
    expect((await screen.findByRole('alert')).textContent).toContain('Mars/Olympus');
    expect((screen.getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(true);
    expect(mockUpdateConfig).not.toHaveBeenCalled();
  });

  it('shows the server message when the save is refused', async () => {
    mockUpdateConfig.mockResolvedValue({ saved: false, error: 'Only admins can change settings' });
    render(<TimezoneSettings orgId="org-1" canEdit />);
    choose('Europe/London');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Only admins can change settings');
  });

  it('opens a saved non-curated zone under Other…', () => {
    mockTimezone = 'America/Phoenix';
    render(<TimezoneSettings orgId="org-1" canEdit />);
    expect(picker().textContent).toContain('Other…');
    expect((screen.getByLabelText('Timezone name') as HTMLInputElement).value).toBe('America/Phoenix');
  });

  it('is read-only without edit rights', () => {
    render(<TimezoneSettings orgId="org-1" canEdit={false} />);
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect((picker() as HTMLButtonElement).disabled).toBe(true);
  });
});
