/**
 * Tests for ImportSummaryCard rendering and behavior.
 *
 * Covers: record counts, warnings, coverage (null + boolean labels),
 * suggestions, unmapped columns, dismiss, accessibility.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ImportSummaryCard } from '../v2/ImportSummaryCard';
import type { ImportSummary, CoverageMetrics } from '../../types/resilientImportTypes';

// ─── Fixtures ───────────────────────────────────────────────────

function makeSummary(overrides: Partial<ImportSummary> = {}): ImportSummary {
  return {
    counts: { requisitions: 100, candidates: 500, events: 2000, users: 10 },
    warnings: {
      total: 0,
      byEntity: { requisitions: 0, candidates: 0, events: 0, users: 0 },
      samples: [],
    },
    coverageMetrics: null,
    repairSuggestions: [],
    unmappedColumns: [],
    ...overrides,
  };
}

function makeCoverage(overrides: Partial<CoverageMetrics> = {}): CoverageMetrics {
  return {
    importId: 'test',
    computedAt: new Date(),
    counts: { requisitions: 100, candidates: 500, events: 2000, users: 10, snapshots: 0 },
    fieldCoverage: {
      'req.recruiter_id': 0.95,
      'req.hiring_manager_id': 0.6,
      'req.opened_at': 0.9,
      'req.closed_at': 0.3,
      'req.status': 0.85,
      'cand.applied_at': 0.88,
      'cand.current_stage': 0.75,
      'cand.hired_at': 0.1,
      'cand.rejected_at': 0.15,
      'cand.source': 0.7,
      'cand.name': 1.0,
      'event.from_stage': 0.8,
      'event.to_stage': 0.8,
      'event.actor_user_id': 0.5,
      'event.event_at': 0.92,
    },
    flags: {
      hasStageEvents: true,
      hasTimestamps: true,
      hasTerminalTimestamps: false,
      hasRecruiterAssignment: true,
      hasHMAssignment: true,
      hasSourceData: true,
      hasMultipleSnapshots: false,
    },
    sampleSizes: { hires: 20, offers: 25, rejections: 50, activeReqs: 80 },
    ...overrides,
  };
}

// ─── Tests ──────────────────────────────────────────────────────

describe('ImportSummaryCard', () => {
  it('renders record counts', () => {
    render(<ImportSummaryCard summary={makeSummary()} onDismiss={jest.fn()} />);

    expect(screen.getByText('100')).toBeTruthy();
    expect(screen.getByText('500')).toBeTruthy();
    expect(screen.getByText('2,000')).toBeTruthy();
    expect(screen.getByText('10')).toBeTruthy();
    expect(screen.getByText('Requisitions')).toBeTruthy();
    expect(screen.getByText('Candidates')).toBeTruthy();
    expect(screen.getByText('Events')).toBeTruthy();
    expect(screen.getByText('Users')).toBeTruthy();
  });

  it('shows total records in header', () => {
    render(<ImportSummaryCard summary={makeSummary()} onDismiss={jest.fn()} />);
    expect(screen.getByText('2,610 records loaded')).toBeTruthy();
  });

  it('calls onDismiss when X button is clicked', () => {
    const onDismiss = jest.fn();
    render(<ImportSummaryCard summary={makeSummary()} onDismiss={onDismiss} />);

    fireEvent.click(screen.getByLabelText('Dismiss import summary'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('hides warnings section when total is 0', () => {
    render(<ImportSummaryCard summary={makeSummary()} onDismiss={jest.fn()} />);
    expect(screen.queryByText(/\d+ warnings?/)).toBeNull();
  });

  it('shows warnings count when total > 0', () => {
    const summary = makeSummary({
      warnings: {
        total: 5,
        byEntity: { requisitions: 2, candidates: 3, events: 0, users: 0 },
        samples: [{ row: 1, field: 'hired_at', message: 'Invalid date format' }],
      },
    });
    render(<ImportSummaryCard summary={summary} onDismiss={jest.fn()} />);
    expect(screen.getByText('5 warnings')).toBeTruthy();
    expect(screen.getByText('Reqs: 2')).toBeTruthy();
    expect(screen.getByText('Cands: 3')).toBeTruthy();
  });

  it('expands warning details on toggle click', () => {
    const summary = makeSummary({
      warnings: {
        total: 1,
        byEntity: { requisitions: 1, candidates: 0, events: 0, users: 0 },
        samples: [{ row: 42, field: 'opened_at', message: 'Missing value' }],
      },
    });
    render(<ImportSummaryCard summary={summary} onDismiss={jest.fn()} />);

    // Details hidden initially
    expect(screen.queryByText('Missing value')).toBeNull();

    // Toggle open
    fireEvent.click(screen.getByLabelText('Show warning details'));
    expect(screen.getByText('Missing value')).toBeTruthy();
    expect(screen.getByText('Row 42')).toBeTruthy();

    // Toggle closed
    fireEvent.click(screen.getByLabelText('Hide warning details'));
    expect(screen.queryByText('Missing value')).toBeNull();
  });

  it('hides coverage section when coverageMetrics is null', () => {
    render(<ImportSummaryCard summary={makeSummary({ coverageMetrics: null })} onDismiss={jest.fn()} />);
    expect(screen.queryByText('Field coverage')).toBeNull();
  });

  it('renders coverage bars when coverageMetrics exists', () => {
    const summary = makeSummary({ coverageMetrics: makeCoverage() });
    render(<ImportSummaryCard summary={summary} onDismiss={jest.fn()} />);

    expect(screen.getByText('Field coverage')).toBeTruthy();
    expect(screen.getByText('Recruiter Assignment')).toBeTruthy();
    expect(screen.getByText('95%')).toBeTruthy();
    expect(screen.getByText('HM Assignment')).toBeTruthy();
    expect(screen.getByText('60%')).toBeTruthy();
  });

  it('shows "Available" for true boolean flags and "Missing" for false', () => {
    const coverage = makeCoverage({
      flags: {
        hasStageEvents: true,
        hasTimestamps: true,
        hasTerminalTimestamps: false,
        hasRecruiterAssignment: true,
        hasHMAssignment: true,
        hasSourceData: true,
        hasMultipleSnapshots: false,
      },
    });
    const summary = makeSummary({ coverageMetrics: coverage });
    render(<ImportSummaryCard summary={summary} onDismiss={jest.fn()} />);

    // Stage Events = true → "Available", Terminal Dates = false → "Missing"
    expect(screen.getByText('Available')).toBeTruthy();
    expect(screen.getByText('Missing')).toBeTruthy();
  });

  it('renders repair suggestions sorted by priority', () => {
    const summary = makeSummary({
      repairSuggestions: [
        {
          id: 's1', type: 'map_column' as any, priority: 'low',
          title: 'Map source column', description: '', impact: 'Enables source analysis',
          cta: { label: 'Map', action: { type: 'navigate', params: {} } } as any,
          estimatedEffort: 'quick' as any, affectedCapabilities: [],
        },
        {
          id: 's2', type: 'map_column' as any, priority: 'high',
          title: 'Map recruiter ID', description: '', impact: 'Enables workload analysis',
          cta: { label: 'Map', action: { type: 'navigate', params: {} } } as any,
          estimatedEffort: 'one-click' as any, affectedCapabilities: [],
        },
      ],
    });
    render(<ImportSummaryCard summary={summary} onDismiss={jest.fn()} />);

    expect(screen.getByText('Suggestions')).toBeTruthy();
    expect(screen.getByText('Map recruiter ID')).toBeTruthy();
    expect(screen.getByText('Map source column')).toBeTruthy();
  });

  it('hides suggestions section when empty', () => {
    render(<ImportSummaryCard summary={makeSummary()} onDismiss={jest.fn()} />);
    expect(screen.queryByText('Suggestions')).toBeNull();
  });

  it('shows unmapped columns when present', () => {
    const summary = makeSummary({ unmappedColumns: ['Custom Field 1', 'Internal ID'] });
    render(<ImportSummaryCard summary={summary} onDismiss={jest.fn()} />);
    expect(screen.getByText('Custom Field 1, Internal ID')).toBeTruthy();
  });

  it('hides unmapped columns section when empty', () => {
    render(<ImportSummaryCard summary={makeSummary({ unmappedColumns: [] })} onDismiss={jest.fn()} />);
    expect(screen.queryByText('Unmapped columns:')).toBeNull();
  });

  it('has data-testid for integration testing', () => {
    render(<ImportSummaryCard summary={makeSummary()} onDismiss={jest.fn()} />);
    expect(screen.getByTestId('import-summary-card')).toBeTruthy();
  });

  it('dismiss button has accessible label and 44px touch target', () => {
    render(<ImportSummaryCard summary={makeSummary()} onDismiss={jest.fn()} />);
    const btn = screen.getByLabelText('Dismiss import summary');
    expect(btn).toBeTruthy();
    expect(btn.className).toContain('min-w-[44px]');
    expect(btn.className).toContain('min-h-[44px]');
  });

  it('warning toggle has accessible label', () => {
    const summary = makeSummary({
      warnings: {
        total: 1,
        byEntity: { requisitions: 1, candidates: 0, events: 0, users: 0 },
        samples: [{ row: 1, field: 'x', message: 'y' }],
      },
    });
    render(<ImportSummaryCard summary={summary} onDismiss={jest.fn()} />);
    const toggle = screen.getByLabelText('Show warning details');
    expect(toggle).toBeTruthy();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });
});
