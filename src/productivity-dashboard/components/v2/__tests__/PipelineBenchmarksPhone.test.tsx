/**
 * Pipeline targets on a phone: Reset to defaults waits in the stage card's ⋯
 * (it still asks first), and the Actuals line, which says which period every
 * actual rate covers, stays right above the stages.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PipelineBenchmarksTab } from '../PipelineBenchmarksTab';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: null, user: null }) }));
jest.mock('../../../services/configService', () => ({ loadOrgConfig: jest.fn(), saveOrgConfig: jest.fn() }));
jest.mock('../evidence', () => ({
  ...jest.requireActual('../evidence'),
  useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: () => {} }),
}));

const { useDashboard } = require('../../../hooks/useDashboardContext');

function renderTab() {
  useDashboard.mockReturnValue({
    state: {
      dataStore: { candidates: [], requisitions: [], users: [] },
      filters: { dateRange: { startDate: new Date('2026-07-01T00:00:00Z'), endDate: new Date('2026-09-30T00:00:00Z') } },
      overview: { recruiterSummaries: [], funnelConversion: undefined, medianTTF: null },
    },
  });
  return render(<PipelineBenchmarksTab />);
}

describe('Pipeline targets on a phone', () => {
  test('Reset to defaults moves into the stage card\'s ⋯ and still asks first', async () => {
    renderTab();
    expect(screen.queryByRole('button', { name: 'Reset to defaults' })).toBeNull();
    expect(screen.getByText(/^Actuals:/)).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('button', { name: 'More for Stage pass-through rates' }), { key: 'ArrowDown' });
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Reset to defaults…' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Reset pipeline targets?' })).toBeTruthy());
  });
});
