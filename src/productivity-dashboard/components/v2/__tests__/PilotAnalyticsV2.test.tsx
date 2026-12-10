import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PilotAnalyticsV2 } from '../PilotAnalyticsV2';

// Mock useAuth — use closure variable so resetMocks doesn't lose the reference
let mockUserRole = 'admin';
let mockOrgId: string | null = 'org-test-123';
jest.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    userRole: mockUserRole,
    currentOrg: mockOrgId ? { id: mockOrgId, name: 'Test Org', slug: 'test-org' } : null,
  }),
}));

// Mock pilotMetricsService — bare jest.fn() in factory, re-establish in beforeEach
jest.mock('../../../services/pilotMetricsService', () => ({
  fetchPilotMetrics: jest.fn(),
  // The usage panels are exercised in UsageSection.test.tsx; here they stay empty.
  fetchUsageByUser: jest.fn().mockResolvedValue([]),
  fetchUsageByDay: jest.fn().mockResolvedValue([]),
  fetchRecentActivity: jest.fn().mockResolvedValue([]),
}));

const FULL_METRICS = {
  totalPlanningSessions: 12,
  avgSessionMinutes: 23.5,
  avgDecisionsPerSession: 4.2,
  avgSpreadImprovementPct: 8.3,
  totalDecisions: 50,
  acceptedDecisions: 35,
  uniquePlanningSessions: 20,
  uniquePlanningUsers: 5,
  followThroughUpdates: 18,
};

// Re-require in beforeEach to get fresh mock references after resetMocks
let fetchPilotMetrics: jest.Mock;

beforeEach(() => {
  mockUserRole = 'admin';
  mockOrgId = 'org-test-123';

  // Re-acquire mock reference (resetMocks clears implementation but not module cache)
  const mod = require('../../../services/pilotMetricsService');
  fetchPilotMetrics = mod.fetchPilotMetrics as jest.Mock;
  (mod.fetchUsageByUser as jest.Mock).mockResolvedValue([]);
  (mod.fetchUsageByDay as jest.Mock).mockResolvedValue([]);
  (mod.fetchRecentActivity as jest.Mock).mockResolvedValue([]);

  // Re-spy localStorage (resetMocks clears spies)
  jest.spyOn(Storage.prototype, 'getItem').mockImplementation(
    (key: string) => key === 'current_org_id' ? 'org-test-123' : null
  );
});

describe('PilotAnalyticsV2', () => {
  it('shows access gate for non-admin users', () => {
    mockUserRole = 'member';
    render(<PilotAnalyticsV2 />);

    expect(screen.getByText('Admin access required')).toBeTruthy();
    expect(screen.queryByText('Member activity')).toBeNull();
  });

  it('shows loading state while fetching', () => {
    fetchPilotMetrics.mockReturnValue(new Promise(() => {})); // never resolves
    render(<PilotAnalyticsV2 />);

    // The subview header carries the title; the usage section stays on
    // screen while the planning metrics load, above the skeleton.
    expect(screen.getByText('Member activity')).toBeTruthy();
    expect(document.querySelector('.animate-pulse')).not.toBeNull();
  });

  it('renders KPI cards with fetched data', async () => {
    fetchPilotMetrics.mockResolvedValue(FULL_METRICS);
    render(<PilotAnalyticsV2 />);

    await waitFor(() => {
      expect(document.querySelector('.animate-pulse')).toBeNull();
    });

    // KPI values (use getAllByText for values that appear in multiple sections)
    expect(screen.getAllByText('12').length).toBeGreaterThanOrEqual(1); // planning sessions
    expect(screen.getByText('24m')).toBeTruthy(); // avg session duration (23.5 rounds to 24)
    expect(screen.getAllByText('5').length).toBeGreaterThanOrEqual(1);  // active planners
    expect(screen.getByText('18')).toBeTruthy(); // follow-through updates

    // Decision metrics
    expect(screen.getByText('50')).toBeTruthy();   // total decisions
    expect(screen.getByText(/35 accepted/)).toBeTruthy();
    expect(screen.getByText('4.2')).toBeTruthy();  // avg decisions/session
    expect(screen.getByText('+8.3%')).toBeTruthy(); // spread improvement
  });

  it('shows empty state when no sessions recorded', async () => {
    fetchPilotMetrics.mockResolvedValue({
      ...FULL_METRICS,
      totalPlanningSessions: 0,
      totalDecisions: 0,
    });
    render(<PilotAnalyticsV2 />);

    await waitFor(() => {
      expect(screen.getByText(/No planning sessions recorded/)).toBeTruthy();
    });
  });

  it('handles fetch error gracefully', async () => {
    fetchPilotMetrics.mockResolvedValue(null);
    render(<PilotAnalyticsV2 />);

    await waitFor(() => {
      expect(screen.getByText(/Planning metrics could not be loaded/)).toBeTruthy();
    });
  });

  it('calls fetchPilotMetrics with the org ID from auth state', async () => {
    fetchPilotMetrics.mockResolvedValue(FULL_METRICS);
    render(<PilotAnalyticsV2 />);

    await waitFor(() => {
      expect(fetchPilotMetrics).toHaveBeenCalledWith('org-test-123');
    });
  });

  it('refetches for the new org when the user switches organizations', async () => {
    fetchPilotMetrics.mockResolvedValue(FULL_METRICS);
    const { rerender } = render(<PilotAnalyticsV2 />);
    await waitFor(() => {
      expect(fetchPilotMetrics).toHaveBeenCalledWith('org-test-123');
    });

    mockOrgId = 'org-other-456';
    rerender(<PilotAnalyticsV2 />);

    await waitFor(() => {
      expect(fetchPilotMetrics).toHaveBeenCalledWith('org-other-456');
    });
  });

  it('never renders an acceptance rate with no denominator', async () => {
    fetchPilotMetrics.mockResolvedValue({
      ...FULL_METRICS,
      totalDecisions: 0,
      acceptedDecisions: 0,
    });
    render(<PilotAnalyticsV2 />);

    await waitFor(() => {
      expect(screen.getByText('Decision metrics')).toBeTruthy();
    });
    expect(screen.queryByText(/\(—%\)/)).toBeNull();
    expect(screen.getByText(/no decisions recorded/)).toBeTruthy();
  });

  it('renders for super_admin role', async () => {
    mockUserRole = 'super_admin';
    fetchPilotMetrics.mockResolvedValue(FULL_METRICS);
    render(<PilotAnalyticsV2 />);

    await waitFor(() => {
      expect(document.querySelector('.animate-pulse')).toBeNull();
    });
    expect(screen.queryByText('Admin access required')).toBeNull();
  });

  it('shows negative spread improvement in destructive color', async () => {
    fetchPilotMetrics.mockResolvedValue({
      ...FULL_METRICS,
      avgSpreadImprovementPct: -3.2,
    });
    render(<PilotAnalyticsV2 />);

    await waitFor(() => {
      expect(screen.getByText('-3.2%')).toBeTruthy();
    });
  });

  it('handles null averages gracefully', async () => {
    fetchPilotMetrics.mockResolvedValue({
      ...FULL_METRICS,
      avgSessionMinutes: null,
      avgDecisionsPerSession: null,
      avgSpreadImprovementPct: null,
    });
    render(<PilotAnalyticsV2 />);

    // The header shows while metrics load; wait for the metrics themselves.
    await screen.findByText('Planning sessions');

    // Dashes for null values
    const dashes = screen.getAllByText('—');
    expect(dashes.length).toBeGreaterThanOrEqual(2);
  });
});

describe('PilotAnalyticsV2 layout (settings-22)', () => {
  it('leads with who is using PlatoVue and member activity, with planning folded under them', async () => {
    fetchPilotMetrics.mockResolvedValue(FULL_METRICS);
    render(<PilotAnalyticsV2 />);
    const who = await screen.findByRole('heading', { name: 'Who is using PlatoVue' });
    const activity = screen.getByRole('heading', { name: 'Member activity' });
    const toggle = screen.getByRole('button', { name: /Capacity planning adoption/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    // Document order: usage, activity, then the folded planning section.
    expect(who.compareDocumentPosition(activity) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(activity.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps a planning failure inside its own section, opened with its own Retry', async () => {
    fetchPilotMetrics.mockResolvedValue(null);
    render(<PilotAnalyticsV2 />);
    const message = await screen.findByText(/Planning metrics could not be loaded/);
    const toggle = screen.getByRole('button', { name: /Capacity planning adoption/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.closest('section')?.contains(message)).toBe(true);
    // Usage loaded fine, so there is no page-level failure notice.
    expect(screen.queryByText(/Usage and member activity could not be loaded/)).toBeNull();
    expect(within(toggle.closest('section') as HTMLElement).getByRole('button', { name: 'Retry' })).toBeTruthy();
  });
});
