// Business Unit filter + the "Unspecified" option.
//
// Contoso's leaders own a business unit (ALPHA, BETA, Harbor), not a department,
// so the bar needs a Business Unit dropdown between Function and Job Family.
// The same pass fixes the Function dropdown, which listed a literal "null (55)"
// option that matched nothing: missing values now read "Unspecified" and
// select exactly the reqs that are missing that value.

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { FilterBar } from '../FilterBar';
import type { MetricFilters } from '../../../types/metrics';
import { UNSPECIFIED_FILTER_VALUE } from '../../../types/metrics';
import type { Requisition } from '../../../types/entities';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';

const baseDateRange = { startDate: new Date('2026-01-01'), endDate: new Date('2026-03-01') };

// Radix Popover needs these in jsdom
beforeAll(() => {
  (global as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  if (!Element.prototype.hasPointerCapture) {
    (Element.prototype as any).hasPointerCapture = () => false;
    (Element.prototype as any).setPointerCapture = () => {};
    (Element.prototype as any).releasePointerCapture = () => {};
  }
  (Element.prototype as any).scrollIntoView = () => {};
});

function makeReq(overrides: Partial<Requisition>): Requisition {
  return {
    req_id: 'R1',
    req_title: 'Process Engineer',
    function: 'Engineering',
    job_family: 'Software',
    level: 'L4',
    location_type: 'Onsite' as Requisition['location_type'],
    location_region: 'Americas',
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: null,
    closed_at: null,
    status: 'Open' as Requisition['status'],
    hiring_manager_id: 'hm_1',
    recruiter_id: 'rec_1',
    business_unit: 'ALPHA',
    headcount_type: null,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

// 3 x ALPHA, 2 x BETA, 1 with no business unit and no function.
const requisitions: Requisition[] = [
  makeReq({ req_id: 'R1', business_unit: 'ALPHA' }),
  makeReq({ req_id: 'R2', business_unit: 'ALPHA' }),
  makeReq({ req_id: 'R3', business_unit: 'ALPHA' }),
  makeReq({ req_id: 'R4', business_unit: 'BETA', cost_center: 'Engineering - BETA' } as any),
  makeReq({ req_id: 'R5', business_unit: 'BETA', cost_center: 'Finance' } as any),
  makeReq({ req_id: 'R6', business_unit: null, function: null }),
];

const filters: MetricFilters = {
  dateRange: baseDateRange,
  useWeighted: false,
  normalizeByLoad: false,
};

function renderBar(overrides: Partial<MetricFilters> = {}) {
  const onChange = jest.fn();
  render(
    <DataMaskingProvider>
      <FilterBar
        filters={{ ...filters, ...overrides }}
        requisitions={requisitions}
        users={[]}
        onChange={onChange}
      />
    </DataMaskingProvider>
  );
  // The bar starts collapsed
  fireEvent.click(screen.getByRole('button', { name: /^filters/i }));
  return onChange;
}

function openList(triggerName: RegExp, listName: RegExp) {
  fireEvent.click(screen.getByRole('button', { name: triggerName }));
  return within(screen.getByRole('listbox', { name: listName })).getAllByRole('option');
}

describe('FilterBar — Business Unit dropdown', () => {
  it('renders a Business Unit dropdown with every distinct unit and its req count', () => {
    renderBar();

    const options = openList(/all business unit/i, /business unit options/i);
    const labels = options.map(o => o.textContent?.replace(/\s+/g, ' ').trim());

    expect(labels).toEqual(['ALPHA3 reqs', 'BETA2 reqs', 'Unspecified1 req']);
  });

  it('sits between Function and Job family', () => {
    renderBar();
    const labels = Array.from(document.querySelectorAll('span'))
      .map(el => el.textContent)
      .filter(t => t === 'Function' || t === 'Business unit' || t === 'Job family');

    expect(labels).toEqual(['Function', 'Business unit', 'Job family']);
  });

  it('selects a business unit', () => {
    const onChange = renderBar();

    const options = openList(/all business unit/i, /business unit options/i);
    fireEvent.click(options.find(o => o.textContent?.includes('BETA'))!);

    expect(onChange).toHaveBeenCalledWith({ businessUnits: ['BETA'] });
  });

  it('offers a chip with a remove button for the selected unit', () => {
    const onChange = renderBar({ businessUnits: ['BETA'] });

    const remove = screen.getByRole('button', { name: /remove business unit filter/i });
    fireEvent.click(remove);

    expect(onChange).toHaveBeenCalledWith({ businessUnits: undefined });
  });

  it('counts the selected unit in the active filter badge and clears it with Clear all', () => {
    const onChange = renderBar({ businessUnits: ['BETA', 'ALPHA'] });

    expect(screen.getByText('2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /clear all/i }));
    expect(onChange.mock.calls[0][0]).toMatchObject({ businessUnits: undefined });
  });

  it('keeps options keyboard reachable like the other dimensions', () => {
    renderBar();
    const options = openList(/all business unit/i, /business unit options/i);

    options.forEach(option => {
      expect(option.tagName).toBe('BUTTON');
      expect(option.getAttribute('type')).toBe('button');
      option.focus();
      expect(document.activeElement).toBe(option);
    });

    options[0].focus();
    fireEvent.keyDown(options[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(options[1]);
  });
});

describe('FilterBar — Unspecified replaces the "null" option', () => {
  it('never offers a literal "null" option in the Function list', () => {
    renderBar();
    const labels = openList(/all function/i, /function options/i)
      .map(o => o.textContent?.replace(/\s+/g, ' ').trim());

    expect(labels).toEqual(['Engineering5 reqs', 'Unspecified1 req']);
    expect(labels.some(l => l?.startsWith('null'))).toBe(false);
  });

  it('emits the sentinel — not "null" — when Unspecified is picked', () => {
    const onChange = renderBar();
    const options = openList(/all function/i, /function options/i);

    fireEvent.click(options.find(o => o.textContent?.includes('Unspecified'))!);

    expect(onChange).toHaveBeenCalledWith({ functions: [UNSPECIFIED_FILTER_VALUE] });
  });

  it('labels the selected sentinel as Unspecified on the trigger and the chip', () => {
    renderBar({ functions: [UNSPECIFIED_FILTER_VALUE] });

    expect(screen.getByRole('button', { name: /^Unspecified$/ })).toBeTruthy();
    expect(screen.queryByText(UNSPECIFIED_FILTER_VALUE)).toBeNull();
  });
});

describe('FilterBar — Cost Center dropdown', () => {
  it('renders a Cost Center dropdown beside Business Unit with every distinct cost center and its req count', () => {
    renderBar();
    const options = openList(/all cost center/i, /cost center options/i);
    const labels = options.map(o => o.textContent?.replace(/\s+/g, ' ').trim());
    expect(labels).toEqual(['Engineering - BETA1 req', 'Finance1 req', 'Unspecified4 reqs']);
  });

  it('narrows the cost center options to the selected business unit', () => {
    renderBar({ businessUnits: ['BETA'] });
    const options = openList(/all cost center/i, /cost center options/i);
    const labels = options.map(o => o.textContent?.replace(/\s+/g, ' ').trim());
    expect(labels).toEqual(['Engineering - BETA1 req', 'Finance1 req', 'Unspecified0 reqs']);
  });

  it('selects a cost center', () => {
    const onChange = renderBar();
    const options = openList(/all cost center/i, /cost center options/i);
    fireEvent.click(options.find(o => o.textContent?.includes('Finance'))!);
    expect(onChange).toHaveBeenCalledWith({ costCenters: ['Finance'] });
  });

  it('offers a chip to remove a selected cost center', () => {
    renderBar({ costCenters: ['Finance'] });
    expect(screen.getAllByRole('button', { name: /remove cost center filter/i }).length).toBeGreaterThan(0);
  });
});
