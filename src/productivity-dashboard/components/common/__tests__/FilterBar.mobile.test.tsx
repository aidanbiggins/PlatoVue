/**
 * FilterBar on a phone.
 *
 * One summary chip (the window the numbers cover, and how many filters are
 * on) sits in the app bar. Tapping it opens one sheet with every filter, a
 * "Show results" that closes it and a "Reset". The ~1,000px inline
 * form it replaces had no way out. Desktop keeps the glass panel it has
 * always had.
 */

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { FilterBar } from '../FilterBar';
import type { MetricFilters } from '../../../types/metrics';
import type { Requisition } from '../../../types/entities';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';

const ORIGINAL_WIDTH = window.innerWidth;

function setViewport(width: number) {
  (window as any).innerWidth = width;
}

beforeAll(() => {
  (global as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (Element.prototype as any).scrollIntoView = () => {};
});

afterEach(() => setViewport(ORIGINAL_WIDTH));

function makeReq(overrides: Partial<Requisition>): Requisition {
  return {
    req_id: 'R1',
    req_title: 'Engineer',
    function: 'Engineering',
    job_family: 'Software',
    level: 'L4',
    location_type: 'Remote' as Requisition['location_type'],
    location_region: 'Americas',
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: null,
    closed_at: null,
    status: 'Open' as Requisition['status'],
    hiring_manager_id: 'hm_1',
    recruiter_id: 'rec_1',
    business_unit: null,
    headcount_type: null,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

const requisitions = [makeReq({ req_id: 'R1' })];

// A 30-day window, so the bar recognises the "30d" preset.
const end = new Date('2026-03-02T00:00:00Z');
const start = new Date('2026-01-31T00:00:00Z');

function baseFilters(overrides: Partial<MetricFilters> = {}): MetricFilters {
  return {
    dateRange: { startDate: start, endDate: end },
    useWeighted: false,
    normalizeByLoad: false,
    ...overrides,
  };
}

function renderBar(props: Partial<React.ComponentProps<typeof FilterBar>> = {}) {
  return render(
    <DataMaskingProvider>
      <FilterBar
        filters={baseFilters()}
        requisitions={requisitions}
        users={[]}
        onChange={jest.fn()}
        {...props}
      />
    </DataMaskingProvider>
  );
}

const summaryChip = () => screen.getByRole('button', { name: /^Filters:/ });
const sheet = () => screen.getByRole('dialog', { name: 'Filters' });

describe('FilterBar — a summary chip on a phone', () => {
  beforeEach(() => setViewport(390));

  it('is one chip, not the glass panel or an inline form', () => {
    const { container } = renderBar();
    expect(container.querySelector('.glass-panel')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByLabelText('Start date')).toBeNull();
  });

  it('leads with the active date window', () => {
    renderBar();
    expect(summaryChip().textContent).toBe('30d');
    expect(summaryChip().getAttribute('aria-haspopup')).toBe('dialog');
  });

  it('spells out the window when it is not a preset', () => {
    renderBar({
      filters: baseFilters({
        dateRange: { startDate: new Date('2026-01-05T00:00:00Z'), endDate: new Date('2026-02-20T00:00:00Z') },
      }),
    });
    // Local-time formatting, so assert the shape, not the exact day.
    expect(summaryChip().textContent).toMatch(/^Jan \d+–Feb \d+$/);
  });

  it('says how many filters are on, in its text and its name', () => {
    renderBar({ filters: baseFilters({ functions: ['Engineering'], levels: ['L4'] }) });
    expect(summaryChip().textContent).toBe('30d· 2');
    expect(summaryChip().getAttribute('aria-label')).toMatch(/2 active/);
  });

  it('reads "Filters" where no reporting window applies', () => {
    renderBar({ currentInventory: true });
    expect(summaryChip().textContent).toBe('Filters');
    expect(summaryChip().getAttribute('aria-label')).toMatch(/Current inventory/);
  });

  it('has a 44px touch target', () => {
    renderBar();
    expect(summaryChip().className).toContain('min-h-[44px]');
  });

  it('declares no width wider than a 360px viewport', () => {
    const { container } = renderBar();
    expect(container.innerHTML).not.toMatch(/min-w-\[(\d{3,})px\]/);
    expect(container.innerHTML).not.toMatch(/\bw-\[(\d{3,})px\]/);
  });
});

describe('FilterBar — the phone sheet', () => {
  beforeEach(() => setViewport(390));

  it('opens one sheet with the date presets, the dates and the pickers', () => {
    renderBar();
    fireEvent.click(summaryChip());
    const dialog = sheet();
    expect(within(dialog).getByRole('button', { name: '30d' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(dialog).getByLabelText('Start date')).toBeTruthy();
    expect(within(dialog).getByLabelText('End date')).toBeTruthy();
    expect(within(dialog).getByText('Function')).toBeTruthy();
  });

  it('gives the date fields 16px so iOS does not zoom the page on focus', () => {
    renderBar();
    fireEvent.click(summaryChip());
    for (const label of ['Start date', 'End date']) {
      const input = within(sheet()).getByLabelText(label);
      expect(input.className).toContain('text-base');
      expect(input.className).not.toMatch(/(^|\s)text-xs(\s|$)/);
    }
  });

  it('applies a preset at once and closes on Show results', () => {
    const onChange = jest.fn();
    renderBar({ onChange });
    fireEvent.click(summaryChip());
    fireEvent.click(within(sheet()).getByRole('button', { name: '90d' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ dateRange: expect.any(Object) }));
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Show results' }));
    expect(screen.getByRole('dialog', { name: 'Filters', hidden: true })).toBeTruthy();
    expect(summaryChip().getAttribute('aria-expanded')).toBe('false');
  });

  const resetButton = () => within(sheet()).getByRole('button', { name: /^Reset/ }) as HTMLButtonElement;

  it('resets every dimension filter and the window to the 90d the dashboard opens on', () => {
    const onChange = jest.fn();
    renderBar({ onChange, filters: baseFilters({ functions: ['Engineering'] }) });
    fireEvent.click(summaryChip());
    expect(resetButton().textContent).toBe('Reset');
    expect(resetButton().getAttribute('aria-label')).toBe('Reset filters and date range to 90d');
    fireEvent.click(resetButton());
    // One change, so the window and the dimensions never land separately.
    expect(onChange).toHaveBeenCalledTimes(1);
    const change = onChange.mock.calls[0][0];
    expect(change).toEqual(expect.objectContaining({ functions: undefined, recruiterIds: undefined }));
    const days = Math.round((change.dateRange.endDate.getTime() - change.dateRange.startDate.getTime()) / 86400000);
    expect(days).toBe(90);
  });

  it('offers Reset when only the window moved off the default', () => {
    // The base window is 30d with no dimension filters on.
    renderBar();
    fireEvent.click(summaryChip());
    expect(resetButton().disabled).toBe(false);
  });

  it('offers nothing to reset on the default window with no filters on', () => {
    const now = new Date();
    renderBar({ filters: baseFilters({ dateRange: { startDate: new Date(now.getTime() - 90 * 86400000), endDate: now } }) });
    fireEvent.click(summaryChip());
    expect(resetButton().disabled).toBe(true);
  });

  it('resets only the filters where no reporting window applies', () => {
    const onChange = jest.fn();
    renderBar({ onChange, currentInventory: true, filters: baseFilters({ levels: ['L4'] }) });
    fireEvent.click(summaryChip());
    expect(resetButton().getAttribute('aria-label')).toBe('Reset filters');
    fireEvent.click(resetButton());
    expect(onChange).toHaveBeenCalledWith(expect.not.objectContaining({ dateRange: expect.anything() }));
  });

  it('rings the visible pill on focus, not the 44px hit area that fills the app bar', () => {
    renderBar();
    expect(summaryChip().className).not.toContain('focus-visible:ring-2');
    expect((summaryChip().firstElementChild as HTMLElement).className).toContain('group-focus-visible:ring-2');
  });

  it('keeps current inventory free of reporting dates', () => {
    renderBar({ currentInventory: true });
    fireEvent.click(summaryChip());
    expect(within(sheet()).queryByLabelText('Start date')).toBeNull();
    expect(within(sheet()).getByText(/Reporting-period dates do not limit/)).toBeTruthy();
  });
});

describe('FilterBar — controlled expansion', () => {
  it('reports opening to the shell instead of keeping its own state', () => {
    setViewport(390);
    const onExpandedChange = jest.fn();
    renderBar({ expanded: false, onExpandedChange });

    fireEvent.click(summaryChip());

    expect(onExpandedChange).toHaveBeenCalledWith(true);
    // Still closed — the shell owns the state.
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders the sheet open when the shell says it is open', () => {
    setViewport(390);
    renderBar({ expanded: true, onExpandedChange: jest.fn() });
    expect(sheet()).toBeTruthy();
  });
});

describe('FilterBar — desktop is unchanged', () => {
  beforeEach(() => setViewport(1280));

  it('renders the collapsed glass panel, not the summary chip', () => {
    const { container } = renderBar();
    expect(container.querySelector('.glass-panel')).not.toBeNull();
    expect(screen.queryByRole('button', { name: /^Filters:/ })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('still opens inline from its own header', () => {
    const { container } = renderBar();
    fireEvent.click(screen.getAllByRole('button', { name: /filters/i })[0]);
    expect(screen.getByLabelText('Start date')).toBeTruthy();
    expect(container.querySelector('.glass-panel')).not.toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
