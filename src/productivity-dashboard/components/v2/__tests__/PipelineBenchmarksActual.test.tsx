/**
 * Pipeline targets, "Actual" column.
 *
 * Regressions:
 * 1. The actual rates added up the leaderboard rows, which drop the reqs whose
 *    owner has no row. They now read the team funnel the engine computed once
 *    (overview.funnelConversion).
 * 2. A stage the data never records anyone reaching read "0%" and was graded
 *    Critical at -80pp. There is no rate: the cell says "Not recorded", with
 *    no status and no variance, and still opens the candidates who entered.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';

import { PipelineBenchmarksTab } from '../PipelineBenchmarksTab';
import { CanonicalStage } from '../../../types/entities';
import type { FunnelConversionMetrics, RecruiterSummary, StageConversion } from '../../../types/metrics';

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: null, user: null }) }));
jest.mock('../../../services/configService', () => ({ loadOrgConfig: jest.fn(), saveOrgConfig: jest.fn() }));

const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({
  ...jest.requireActual('../evidence'),
  useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: () => {} }),
}));

const { useDashboard } = require('../../../hooks/useDashboardContext');

const AT = new Date('2026-08-01T00:00:00Z');

function step(from: CanonicalStage, to: CanonicalStage, entered: number, converted: number, destinationRecorded = true): StageConversion {
  const ids = Array.from({ length: entered }, (_, i) => `${from}-${i}`);
  return {
    fromStage: from,
    toStage: to,
    entered,
    converted: destinationRecorded ? converted : 0,
    rate: entered > 0 && destinationRecorded ? converted / entered : null,
    destinationRecorded,
    enteredRefs: ids.map(candidateId => ({ candidateId, at: AT })),
    convertedRefs: destinationRecorded ? ids.slice(0, converted).map(candidateId => ({ candidateId, at: AT })) : [],
  };
}

/** One leaderboard row whose funnel reads what the old pooling added up. */
function row(funnel: FunnelConversionMetrics): RecruiterSummary {
  return { recruiterId: 'rec-1', recruiterName: 'Rec One', funnelConversion: funnel } as unknown as RecruiterSummary;
}

function renderTab(teamFunnel: FunnelConversionMetrics | undefined, rows: RecruiterSummary[]) {
  useDashboard.mockReturnValue({
    state: {
      dataStore: { candidates: [], requisitions: [], users: [] },
      filters: { dateRange: { startDate: new Date('2026-07-01T00:00:00Z'), endDate: new Date('2026-09-30T00:00:00Z') } },
      overview: { recruiterSummaries: rows, funnelConversion: teamFunnel, medianTTF: null },
    },
  });
  return render(<PipelineBenchmarksTab />);
}

/** The table row for a stage label ("Offer", "Screen", ...). */
function stageRow(label: string): HTMLElement {
  const cell = screen.getAllByText(label, { selector: 'p' })[0];
  return cell.closest('tr') as HTMLElement;
}

// What the pooled rows said on the review fixture: 0% at three stages.
const pooled: FunnelConversionMetrics = {
  screenToHmScreen: step(CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, 274, 0),
  hmScreenToOnsite: step(CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, 293, 0),
  onsiteToOffer: step(CanonicalStage.ONSITE, CanonicalStage.OFFER, 274, 137),
  offerToHired: step(CanonicalStage.OFFER, CanonicalStage.HIRED, 266, 0),
};

describe('Pipeline targets: actual pass-through', () => {
  beforeEach(() => mockOpenEvidence.mockClear());

  it('reads the team funnel, not the leaderboard rows added up', () => {
    const team: FunnelConversionMetrics = {
      screenToHmScreen: step(CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, 300, 150),
      hmScreenToOnsite: step(CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, 300, 150),
      onsiteToOffer: step(CanonicalStage.ONSITE, CanonicalStage.OFFER, 300, 169),
      offerToHired: step(CanonicalStage.OFFER, CanonicalStage.HIRED, 300, 34),
    };
    renderTab(team, [row(pooled)]);
    const screenRow = within(stageRow('Screen'));
    expect(screenRow.getByText('50%')).toBeTruthy();
    expect(screenRow.getByText('300 entered')).toBeTruthy();
    expect(screen.queryByText('274 entered')).toBeNull();
    expect(within(stageRow('Offer')).getByText('11%')).toBeTruthy();
  });

  it('shows no rate, no status and no variance where the next stage is never recorded', () => {
    const team: FunnelConversionMetrics = {
      ...pooled,
      screenToHmScreen: step(CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, 300, 150),
      hmScreenToOnsite: step(CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, 300, 150),
      offerToHired: step(CanonicalStage.OFFER, CanonicalStage.HIRED, 3, 0, false),
    };
    renderTab(team, [row(pooled)]);
    const offerRow = within(stageRow('Offer'));
    expect(offerRow.getByText('Not recorded · 3 entered')).toBeTruthy();
    expect(offerRow.queryByText('0%')).toBeNull();
    expect(offerRow.queryByText('Critical')).toBeNull();
    expect(offerRow.queryByText(/-80/)).toBeNull();

    // The entrants still open, and nothing claims who passed.
    fireEvent.click(offerRow.getByRole('button', { name: /Offer actual pass-through: no rate/ }));
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    const request = mockOpenEvidence.mock.calls[0][0];
    expect(request.sections.map((s: { key: string }) => s.key)).toEqual(['entered']);
    // What the reached rule reads (stage mappings and dates), never "nothing
    // in this data": a Hired disposition with no hire date is still data.
    expect(request.description).toContain('No stage mapping or date records anyone reaching Hired');
    expect(request.description).not.toMatch(/nothing in this data/i);
    expect(offerRow.getByRole('button', { name: /no stage mapping or date records anyone reaching Hired/ })).toBeTruthy();
  });

  it('opens the entrants and those who reached the next stage for a measured rate', () => {
    const team: FunnelConversionMetrics = { ...pooled, onsiteToOffer: step(CanonicalStage.ONSITE, CanonicalStage.OFFER, 4, 1) };
    renderTab(team, []);
    fireEvent.click(within(stageRow('Onsite')).getByRole('button', { name: /Onsite actual pass-through: 25% of 4 entered reached Offer/ }));
    const request = mockOpenEvidence.mock.calls[0][0];
    expect(request.sections.map((s: { key: string }) => s.key)).toEqual(['entered', 'passed']);
    // A next stage with no record is not blamed on the candidate.
    expect(request.note).toContain('no record of the next stage (skipped or not logged)');
  });

  it('says the rates are not calculated yet, not that nobody entered, before any metrics exist', () => {
    useDashboard.mockReturnValue({
      state: {
        dataStore: { candidates: [], requisitions: [], users: [] },
        filters: { dateRange: { startDate: new Date('2026-07-01T00:00:00Z'), endDate: new Date('2026-09-30T00:00:00Z') } },
        overview: null,
      },
    });
    render(<PipelineBenchmarksTab />);
    const dash = within(stageRow('Screen')).getByTitle('Not calculated yet.');
    expect(dash).toBeTruthy();
    expect(screen.queryAllByTitle('No candidate entered this stage in the selected period.')).toHaveLength(0);
  });

  it('says nobody entered only once the team funnel exists', () => {
    renderTab({ ...pooled, screenToHmScreen: step(CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, 0, 0) }, []);
    expect(within(stageRow('Screen')).getByTitle('No candidate entered this stage in the selected period.')).toBeTruthy();
  });

  it('names the status against the target and the minimum, in points, and says which filters the actuals follow', () => {
    const team: FunnelConversionMetrics = {
      screenToHmScreen: step(CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, 300, 150),
      hmScreenToOnsite: step(CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, 300, 150),
      onsiteToOffer: step(CanonicalStage.ONSITE, CanonicalStage.OFFER, 300, 169),
      offerToHired: step(CanonicalStage.OFFER, CanonicalStage.HIRED, 300, 34),
    };
    renderTab(team, []);
    expect(within(stageRow('Screen')).getByText('At target')).toBeTruthy();
    expect(within(stageRow('HM screen')).getByText('Below target')).toBeTruthy();
    const offer = within(stageRow('Offer'));
    expect(offer.getByText('Below minimum')).toBeTruthy();
    expect(offer.getByText('-69 pts')).toBeTruthy();
    expect(offer.getByText('-69 pts').className).toContain('text-destructive');
    expect(within(stageRow('HM screen')).getByText('-10 pts').className).toContain('text-warning');
    expect(screen.getByText(/Actuals: \w{3} \d+ – \w{3} \d+, 2026 · all reqs/)).toBeTruthy();
  });
});
