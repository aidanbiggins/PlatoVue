/**
 * The Greenhouse host is a typed value, so it saves through the save bar:
 * no inline Save button, no local saved or error text.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GreenhouseLinkHostSetting } from '../GreenhouseLinkHostSetting';

const mockUpdateConfig = jest.fn();
let mockHost: string | null | undefined;
let mockRole = 'admin';
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ userRole: mockRole }) }));
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: { dataStore: { config: { dataWindowDays: 400, greenhouseAppHost: mockHost } } },
    updateConfig: (...a: any[]) => mockUpdateConfig(...a),
  }),
}));

beforeEach(() => {
  mockHost = undefined;
  mockRole = 'admin';
  mockUpdateConfig.mockReset().mockResolvedValue({ saved: true });
});

describe('GreenhouseLinkHostSetting', () => {
  it('has no inline Save button until something is typed', () => {
    render(<GreenhouseLinkHostSetting />);
    expect(screen.queryByRole('button', { name: 'Save host' })).toBeNull();
    expect(screen.getByText(/Current: app\.greenhouse\.io \(default\)/)).toBeTruthy();
  });

  it('saves a pasted URL as its host through the bar', async () => {
    render(<GreenhouseLinkHostSetting />);
    fireEvent.change(screen.getByLabelText('Greenhouse host'), { target: { value: 'https://app2.greenhouse.io/people/1' } });
    expect(screen.getByRole('region', { name: 'Unsaved changes to the Greenhouse host' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save host' }));
    await waitFor(() => expect(mockUpdateConfig).toHaveBeenCalledWith({ dataWindowDays: 400, greenhouseAppHost: 'app2.greenhouse.io' }));
    expect(await screen.findByText('Saved. Links use it right away.')).toBeTruthy();
  });

  it('blocks a value that is not a Greenhouse host and says why', () => {
    render(<GreenhouseLinkHostSetting />);
    fireEvent.change(screen.getByLabelText('Greenhouse host'), { target: { value: 'example.com' } });
    expect(screen.getByRole('alert').textContent).toContain('app2.greenhouse.io');
    expect((screen.getByRole('button', { name: 'Save host' }) as HTMLButtonElement).disabled).toBe(true);
    expect(mockUpdateConfig).not.toHaveBeenCalled();
  });

  it('shows the server message when the save is refused', async () => {
    mockUpdateConfig.mockResolvedValue({ saved: false, error: 'Only admins can change settings' });
    render(<GreenhouseLinkHostSetting />);
    fireEvent.change(screen.getByLabelText('Greenhouse host'), { target: { value: 'app2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save host' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Only admins can change settings');
  });

  it('is read-only for a member', () => {
    mockRole = 'member';
    render(<GreenhouseLinkHostSetting />);
    expect((screen.getByLabelText('Greenhouse host') as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText('Only an organization admin can change this.')).toBeTruthy();
  });
});
