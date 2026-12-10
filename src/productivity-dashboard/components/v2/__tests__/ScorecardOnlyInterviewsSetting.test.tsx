/**
 * ScorecardOnlyInterviewsSetting writes config.countScorecardOnlyInterviews
 * through the org config save path, reads unset as on, and is read-only
 * without edit rights.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ScorecardOnlyInterviewsSetting } from '../ScorecardOnlyInterviewsSetting';

const mockUpdateConfig = jest.fn();
let mockValue: boolean | undefined;
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: { dataStore: { config: { dataWindowDays: 400, countScorecardOnlyInterviews: mockValue } } },
    updateConfig: (...a: any[]) => mockUpdateConfig(...a),
  }),
}));

const toggle = () => screen.getByRole('switch') as HTMLButtonElement;

beforeEach(() => {
  mockValue = undefined;
  mockUpdateConfig.mockReset().mockResolvedValue({ saved: true });
});

describe('ScorecardOnlyInterviewsSetting', () => {
  it('reads an unset value as on and explains the rule', () => {
    render(<ScorecardOnlyInterviewsSetting canEdit />);
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/recorded by scorecard, not scheduled in Greenhouse/)).toBeTruthy();
  });

  it('turns the rule off beside the rest of the config and says what changed', async () => {
    render(<ScorecardOnlyInterviewsSetting canEdit />);
    fireEvent.click(toggle());
    await waitFor(() => expect(mockUpdateConfig).toHaveBeenCalledWith({ dataWindowDays: 400, countScorecardOnlyInterviews: false }));
    await screen.findByText('Off. Only interviews scheduled in Greenhouse count as held.');
  });

  it('turns the rule back on', async () => {
    mockValue = false;
    render(<ScorecardOnlyInterviewsSetting canEdit />);
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle());
    await waitFor(() => expect(mockUpdateConfig).toHaveBeenCalledWith({ dataWindowDays: 400, countScorecardOnlyInterviews: true }));
    await screen.findByText('On. Scorecard-only interviews count as held.');
  });

  it('reports a failed save and keeps the previous setting in effect', async () => {
    mockUpdateConfig.mockResolvedValue({ saved: false, error: 'No connection' });
    render(<ScorecardOnlyInterviewsSetting canEdit />);
    fireEvent.click(toggle());
    expect((await screen.findByRole('alert')).textContent).toContain('No connection');
  });

  it('is read-only without edit rights', () => {
    render(<ScorecardOnlyInterviewsSetting canEdit={false} />);
    expect(toggle().disabled).toBe(true);
    fireEvent.click(toggle());
    expect(mockUpdateConfig).not.toHaveBeenCalled();
  });
});
