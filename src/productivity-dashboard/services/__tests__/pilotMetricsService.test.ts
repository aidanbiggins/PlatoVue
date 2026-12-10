import { fetchPilotMetrics } from '../pilotMetricsService';

// Mock getSupabaseClient — bare jest.fn() in factory
jest.mock('../../../lib/supabase', () => ({
  getSupabaseClient: jest.fn(),
}));

const FULL_ROW = {
  total_planning_sessions: 12,
  avg_session_minutes: 23.5,
  avg_decisions_per_session: 4.2,
  avg_spread_improvement_pct: 8.3,
  total_decisions: 50,
  accepted_decisions: 35,
  unique_planning_sessions: 20,
  unique_planning_users: 5,
  follow_through_updates: 18,
};

// Re-require in beforeEach to survive resetMocks
let getSupabaseClient: jest.Mock;
let mockRpc: jest.Mock;

beforeEach(() => {
  const mod = require('../../../lib/supabase');
  getSupabaseClient = mod.getSupabaseClient as jest.Mock;
  mockRpc = jest.fn();
  getSupabaseClient.mockReturnValue({ rpc: mockRpc });
});

describe('fetchPilotMetrics', () => {
  it('returns correctly mapped camelCase fields', async () => {
    mockRpc.mockResolvedValue({ data: [FULL_ROW], error: null });

    const result = await fetchPilotMetrics('org-123');

    expect(mockRpc).toHaveBeenCalledWith('get_pilot_metrics', { p_org_id: 'org-123' });
    expect(result).toEqual({
      totalPlanningSessions: 12,
      avgSessionMinutes: 23.5,
      avgDecisionsPerSession: 4.2,
      avgSpreadImprovementPct: 8.3,
      totalDecisions: 50,
      acceptedDecisions: 35,
      uniquePlanningSessions: 20,
      uniquePlanningUsers: 5,
      followThroughUpdates: 18,
    });
  });

  it('handles single-row response (not array)', async () => {
    mockRpc.mockResolvedValue({ data: FULL_ROW, error: null });

    const result = await fetchPilotMetrics('org-123');

    expect(result).not.toBeNull();
    expect(result!.totalPlanningSessions).toBe(12);
  });

  it('returns null on RPC error', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'permission denied' } });

    const result = await fetchPilotMetrics('org-123');

    expect(result).toBeNull();
  });

  it('returns null when supabase client is null', async () => {
    getSupabaseClient.mockReturnValue(null);

    const result = await fetchPilotMetrics('org-123');

    expect(result).toBeNull();
  });

  it('handles null numeric fields (averages)', async () => {
    mockRpc.mockResolvedValue({
      data: [{
        ...FULL_ROW,
        avg_session_minutes: null,
        avg_decisions_per_session: null,
        avg_spread_improvement_pct: null,
      }],
      error: null,
    });

    const result = await fetchPilotMetrics('org-123');

    expect(result).not.toBeNull();
    expect(result!.avgSessionMinutes).toBeNull();
    expect(result!.avgDecisionsPerSession).toBeNull();
    expect(result!.avgSpreadImprovementPct).toBeNull();
    expect(result!.totalPlanningSessions).toBe(12);
  });

  it('returns null on empty array response', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null });

    const result = await fetchPilotMetrics('org-123');

    expect(result).toBeNull();
  });

  it('returns null on thrown exception', async () => {
    mockRpc.mockRejectedValue(new Error('network failure'));

    const result = await fetchPilotMetrics('org-123');

    expect(result).toBeNull();
  });

  it('converts string numbers from postgres correctly', async () => {
    mockRpc.mockResolvedValue({
      data: [{
        total_planning_sessions: '7',
        avg_session_minutes: '15.33',
        avg_decisions_per_session: '3.00',
        avg_spread_improvement_pct: '-2.5',
        total_decisions: '25',
        accepted_decisions: '10',
        unique_planning_sessions: '12',
        unique_planning_users: '3',
        follow_through_updates: '8',
      }],
      error: null,
    });

    const result = await fetchPilotMetrics('org-123');

    expect(result).not.toBeNull();
    expect(result!.totalPlanningSessions).toBe(7);
    expect(result!.avgSessionMinutes).toBeCloseTo(15.33);
    expect(result!.avgSpreadImprovementPct).toBeCloseTo(-2.5);
  });
});
