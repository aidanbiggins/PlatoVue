// Command Center panel shell contract.
//
// The four panels on the home screen drifted apart: hand-rolled tiles beside
// KPICardV2 cards, a `bg-card` list beside `glass-panel` peers, severity-tinted
// backgrounds where the standard is neutral + a coloured left border, and a
// bare "No open actions. Great work!" string where an empty state belongs.
// These tests pin the shell, not the numbers.

import React from 'react';
import { render, screen, within } from '@testing-library/react';

import { ActionsPanelSection } from '../ActionsPanelSection';
import { BottleneckPanelV2, SEVERITY_BORDER } from '../BottleneckPanelV2';
import { createBottlenecks } from '../commandCenterHelpers';
import { OffersOutPanelV2 } from '../offers-out/OffersOutPanelV2';
import type { Candidate } from '../../../types/entities';
import { HealthKPIsSection } from '../HealthKPIsSection';
import type { ActionItem } from '../../../types/actionTypes';
import type { BottleneckItem } from '../types';

jest.mock('../../../hooks/useMetricConfidence', () => ({
  useMetricConfidence: () => new Map(),
  useMetricConfidenceCaveats: () => new Map(),
}));

jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// The Actions panel masks owner names through the data-masking provider.
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (v: string) => `masked:${v}`, isMasked: true }),
}));


function action(overrides: Partial<ActionItem> = {}): ActionItem {
  return {
    action_id: 'a1',
    owner_type: 'HIRING_MANAGER',
    owner_id: 'hm_1',
    owner_name: 'HM One',
    req_id: 'R1',
    req_title: 'Process Engineer',
    action_type: 'CHASE_FEEDBACK' as ActionItem['action_type'],
    title: 'Chase interview feedback',
    priority: 'P0',
    due_in_days: -2,
    due_date: new Date('2026-09-01'),
    evidence: { kpi_key: 'hm_latency', explain_provider_key: 'hm_friction', short_reason: '2d overdue' },
    recommended_steps: [],
    created_at: new Date('2026-09-01'),
    status: 'OPEN',
    ...overrides,
  } as ActionItem;
}

/** No panel may transition every property, and no panel may hand-roll a
 *  heading with its own size classes. */
function assertNoBannedMarkup(container: HTMLElement) {
  expect(container.innerHTML).not.toContain('transition-all');
  container.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((h) => {
    expect(h.className).not.toMatch(/text-\[/);
  });
}

describe('ActionsPanelSection', () => {
  it('shows an empty state, not a bare sentence, when nothing is open', () => {
    const { container } = render(
      <ActionsPanelSection
        openActions={[]}
        actionCount={0}
        onViewAll={jest.fn()}
        onMarkDone={jest.fn()}
        onSelectAction={jest.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: /no open actions/i })).toBeTruthy();
    expect(container.textContent).not.toContain('Great work!');
    assertNoBannedMarkup(container);
  });

  it('shows a skeleton while actions are still being computed', () => {
    const { container } = render(
      <ActionsPanelSection
        openActions={[]}
        actionCount={0}
        onViewAll={jest.fn()}
        onMarkDone={jest.fn()}
        onSelectAction={jest.fn()}
        isLoading
      />
    );

    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { name: /no open actions/i })).toBeNull();
  });

  it('labels priority and owner with the same words the modal uses', () => {
    render(
      <ActionsPanelSection
        openActions={[action()]}
        actionCount={1}
        onViewAll={jest.fn()}
        onMarkDone={jest.fn()}
        onSelectAction={jest.fn()}
      />
    );

    // Priority rides the row's left stripe; its words stay with the row for a screen reader.
    expect(document.querySelector('[data-action-priority="P0"]')).toBeTruthy();
    expect(screen.getByText(', P0 — blocks execution')).toBeTruthy();
    expect(screen.getByText('Hiring manager')).toBeTruthy();
  });

  it('names the owner on the row, masked by the provider, with the role beside it', () => {
    render(
      <ActionsPanelSection
        openActions={[action({ owner_name: 'Patricia Brown' })]}
        actionCount={1}
        onViewAll={jest.fn()}
        onMarkDone={jest.fn()}
        onSelectAction={jest.fn()}
      />
    );
    expect(screen.getByText('masked:Patricia Brown')).toBeTruthy();
    expect(screen.queryByText('Patricia Brown')).toBeNull();
    expect(screen.getByText('Hiring manager')).toBeTruthy();
    // The priority scale is visible on hover, not only to screen readers.
    expect(document.querySelector('[data-action-priority="P0"] button[title="P0 — blocks execution"]')).toBeTruthy();
  });

  it('keeps the role-only badge for an action with no owner name', () => {
    render(
      <ActionsPanelSection
        openActions={[action({ owner_name: undefined as unknown as string })]}
        actionCount={1}
        onViewAll={jest.fn()}
        onMarkDone={jest.fn()}
        onSelectAction={jest.fn()}
      />
    );
    expect(screen.getByText('Hiring manager')).toBeTruthy();
    expect(screen.queryByText(/^masked:/)).toBeNull();
  });

  it('puts the list on the shared glass panel surface', () => {
    const { container } = render(
      <ActionsPanelSection
        openActions={[action()]}
        actionCount={1}
        onViewAll={jest.fn()}
        onMarkDone={jest.fn()}
        onSelectAction={jest.fn()}
      />
    );
    expect(container.querySelector('.glass-panel')).toBeTruthy();
  });
});

describe('BottleneckPanelV2', () => {
  const bottleneck: BottleneckItem = {
    id: 'b1',
    type: 'stage',
    name: 'Onsite',
    metric: 'Time in Stage',
    value: 21,
    severity: 'bad',
    impact: 'Onsite is the slowest step in the pipeline.',
    recommendation: 'Chase the two oldest onsite candidates.',
  } as BottleneckItem;

  it('uses a neutral row with a status stripe, not a tinted fill', () => {
    const { container } = render(<BottleneckPanelV2 bottlenecks={[bottleneck]} onRiskClick={jest.fn()} />);

    const row = screen.getByRole('button', { name: /Onsite/ });
    // No resting fill at all: only the hover state tints the row.
    expect(row.className).not.toMatch(/(^|\s)bg-/);
    const stripe = row.querySelector('[data-bottleneck-status]') as HTMLElement;
    expect(stripe.getAttribute('data-bottleneck-status')).toBe('bad');
    // jsdom drops `hsl(var(--x))`, so the colour is pinned at the source.
    expect(SEVERITY_BORDER.bad).toBe('hsl(var(--destructive))');
    assertNoBannedMarkup(container);
  });

  it('leads with the number and one line of what it counts; what to do is in the drawer', () => {
    render(<BottleneckPanelV2 bottlenecks={[{ ...bottleneck, unit: 'days' }]} onRiskClick={jest.fn()} />);
    expect(screen.getByText('21d').className).toContain('text-lg');
    expect(screen.queryByText('Chase the two oldest onsite candidates.')).toBeNull();
  });

  it('is not a button when there is nowhere to click through to', () => {
    const { container } = render(<BottleneckPanelV2 bottlenecks={[bottleneck]} />);
    expect(container.querySelector('button')).toBeNull();
  });

  it('renders an empty state heading when nothing is holding the pipeline back', () => {
    render(<BottleneckPanelV2 bottlenecks={[]} />);
    expect(screen.getByRole('heading', { name: /no bottlenecks detected/i })).toBeTruthy();
  });

  // The producer declares the unit; the panel must not guess it from the
  // metric label. 'Offer accept rate' has no capital "Rate", so the old
  // label-sniffing printed a bare `62` for a percentage.
  it.each([
    ['percent', '%'],
    ['days', 'd'],
    ['hours', 'h'],
    ['count', ''],
  ] as const)('prints the %s unit declared by the producer', (unit, suffix) => {
    render(
      <BottleneckPanelV2
        bottlenecks={[{ ...bottleneck, metric: 'Offer accept rate', value: 62, unit }]}
      />
    );
    expect(screen.getByText(`62${suffix}`)).toBeTruthy();
  });

  it('falls back to the metric label when an item declares no unit', () => {
    render(<BottleneckPanelV2 bottlenecks={[{ ...bottleneck, metric: 'Median Days', value: 51 }]} />);
    expect(screen.getByText('51d')).toBeTruthy();
  });
});

describe('createBottlenecks units', () => {
  it('declares the unit for every item it builds', () => {
    const items = createBottlenecks(
      {
        medianTTF: 62,
        totalOfferAcceptanceRate: 0.42,
      } as unknown as Parameters<typeof createBottlenecks>[0],
      [
        {
          hmId: 'hm1',
          hmName: 'Dana Ruiz',
          feedbackLatencyMedian: 120,
        } as unknown as Parameters<typeof createBottlenecks>[1][number],
      ],
      6,
      3,
    );

    const byId = new Map(items.map(i => [i.id, i.unit]));
    expect(byId.get('zombie-reqs')).toBe('count');
    expect(byId.get('stalled-reqs')).toBe('count');
    expect(byId.get('ttf-slow')).toBe('days');
    expect(byId.get('hm-slow-0')).toBe('days');
    // The row names whose waits it is the median of, so it opens them.
    expect(items.find(i => i.id === 'hm-slow-0')?.hmId).toBe('hm1');
    expect(byId.get('accept-rate-low')).toBe('percent');
    expect(items.every(i => i.unit !== undefined)).toBe(true);
  });
});

describe('OffersOutPanelV2', () => {
  const pending = (n: number) => Array.from({ length: n }, (_, i) => ({ candidate_id: `c${i}`, req_id: 'r1' })) as unknown as Candidate[];
  function renderOffersOut(evidence = { pending: 4, scored: 4, specific: 0, general: 4, unestimated: 0, overallSampleSize: 120 }) {
    return render(
      <OffersOutPanelV2
        offers={{ pending: pending(4), rows: [], odds: new Map(), open: jest.fn(), preparing: [], openPreparing: jest.fn() }}
        expectedHires={2.4}
        evidence={evidence}
        onEvidenceClick={jest.fn()}
        onViewOffers={jest.fn()}
      />
    );
  }

  it('renders its two tiles (offers out, and the hires they should bring) as KPI cards, not hand-rolled boxes', () => {
    renderOffersOut();

    // Open reqs is the runway's and Health's count; the evidence is Expected hires' own line (owner, 2026-10-22).
    const cards = [screen.getByRole('button', { name: 'Pending offers: 4' }), screen.getByRole('button', { name: 'Expected from offers: 2.4' })]
      .map(button => button.closest('.glass-panel') as HTMLElement);
    cards.forEach((card) => {
      expect(card).toBeTruthy();
      // KPICardV2 draws no decorative border: a stripe marks a status only.
      expect(card.style.borderLeftWidth).toBe('');
    });
    // No `transition-all` assertion here: the tiles are KPICardV2, whose own
    // container class is owned by the shared-primitives pass.
  });

  it('names unestimated offers under Expected from offers, and nothing when every offer is weighted', () => {
    const { unmount } = renderOffersOut({ pending: 4, scored: 3, specific: 2, general: 1, unestimated: 1, overallSampleSize: 120 });
    expect(screen.queryByText('Forecast evidence')).toBeNull();
    expect(screen.getByText('1 of 4 not estimated')).toBeTruthy();
    unmount();
    renderOffersOut({ pending: 4, scored: 4, specific: 3, general: 1, unestimated: 0, overallSampleSize: 120 });
    expect(screen.queryByText(/weighted by/)).toBeNull();
    expect(screen.queryByText(/Confidence/)).toBeNull();
  });

  it('does not colour a neutral count', () => {
    const { container } = renderOffersOut();
    expect(container.innerHTML).not.toContain('font-semibold text-success');
    expect(container.innerHTML).not.toContain('font-semibold text-warning');
  });
});

describe('HealthKPIsSection', () => {
  it('shows six KPI skeletons while metrics are computing', () => {
    const { container } = render(
      <HealthKPIsSection kpiMetrics={[]} onKpiClick={jest.fn()} onViewDetails={jest.fn()} isLoading />
    );
    expect(container.querySelectorAll('.animate-pulse').length).toBe(6);
  });

  it('puts the section header on the documented divider pattern', () => {
    const { container } = render(
      <HealthKPIsSection kpiMetrics={[]} onKpiClick={jest.fn()} onViewDetails={jest.fn()} />
    );
    const heading = screen.getByRole('heading', { name: 'Health' });
    const header = heading.closest('div')?.parentElement as HTMLElement;
    expect(header.className).toContain('border-b');
    expect(header.className).toContain('border-border/50');
    assertNoBannedMarkup(container);
  });

  it('gives the header action a real touch target, named for its destination', () => {
    render(<HealthKPIsSection kpiMetrics={[]} onKpiClick={jest.fn()} onViewDetails={jest.fn()} />);
    const button = screen.getByRole('button', { name: /^overview$/i });
    expect(button.className).toContain('min-h-[44px]');
    expect(screen.queryByRole('button', { name: /view details/i })).toBeNull();
  });

  it('forwards the prior-period comparison to each tile, as the Overview tiles show it', () => {
    render(
      <HealthKPIsSection
        kpiMetrics={[
          { id: 'ttf', label: 'Median time to fill (TTF)', value: '50d', status: 'good', priorValue: '42d', priorLabel: 'prior 90d', trend: 'up', lowerIsBetter: true },
          { id: 'stalled', label: 'Stalled reqs', value: 4, status: 'warn' },
        ]}
        onKpiClick={jest.fn()}
        onViewDetails={jest.fn()}
      />
    );
    expect(screen.getByText('vs 42d')).toBeTruthy();
    expect(screen.getByText('prior 90d')).toBeTruthy();
    // A rise in time to fill is a bad trend.
    expect(screen.getByText('vs 42d').className).toContain('text-destructive');
    expect(screen.queryAllByText(/^vs /)).toHaveLength(1);
  });
});

describe('every Command Center panel', () => {
  it('renders exactly one heading level per section header', () => {
    const { container } = render(
      <OffersOutPanelV2
        offers={{ pending: [], rows: [], odds: new Map(), open: jest.fn(), preparing: [], openPreparing: jest.fn() }}
        expectedHires={0}
        evidence={{ pending: 0, scored: 0, specific: 0, general: 0, unestimated: 0, overallSampleSize: 0 }}
        onEvidenceClick={jest.fn()}
        onViewOffers={jest.fn()}
      />
    );
    const section = container.querySelector('section') as HTMLElement;
    expect(within(section).getByRole('heading', { name: 'Offers out' }).tagName).toBe('H2');
  });
});
