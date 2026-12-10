import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { FilterBar } from '../FilterBar';
import type { MetricFilters } from '../../../types/metrics';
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

const requisitions: Requisition[] = [
  makeReq({ req_id: 'R1', function: 'Engineering' }),
  makeReq({ req_id: 'R2', function: 'Sales', recruiter_id: 'rec_2', hiring_manager_id: 'hm_2' }),
];

const filters: MetricFilters = {
  dateRange: baseDateRange,
  useWeighted: false,
  normalizeByLoad: false,
};

function renderBar(onChange = jest.fn()) {
  render(
    <DataMaskingProvider>
      <FilterBar
        filters={filters}
        requisitions={requisitions}
        users={[]}
        onChange={onChange}
      />
    </DataMaskingProvider>
  );
  // The bar starts collapsed
  fireEvent.click(screen.getByRole('button', { name: /filters/i }));
  return onChange;
}

describe('FilterBar accessibility', () => {
  it('labels the custom date range inputs', () => {
    renderBar();
    expect(screen.getByLabelText('Start date')).toBeTruthy();
    expect(screen.getByLabelText('End date')).toBeTruthy();
  });

  it('reads the date inputs as whole local days: the end date runs to the end of that day', () => {
    const onChange = renderBar();
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2026-02-20' } });
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0].dateRange.endDate).toEqual(new Date(2026, 1, 20, 23, 59, 59, 999));
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-01-05' } });
    expect(onChange.mock.calls[onChange.mock.calls.length - 1][0].dateRange.startDate).toEqual(new Date(2026, 0, 5));
  });

  it('renders filter options as keyboard-focusable buttons inside a listbox', () => {
    renderBar();

    fireEvent.click(screen.getByRole('button', { name: /all function/i }));

    const listbox = screen.getByRole('listbox', { name: /function options/i });
    expect(listbox.getAttribute('aria-multiselectable')).toBe('true');

    const options = within(listbox).getAllByRole('option');
    expect(options.length).toBe(2);

    options.forEach((option) => {
      // Native <button> => in the tab order and activatable with Enter/Space
      expect(option.tagName).toBe('BUTTON');
      expect(option.getAttribute('type')).toBe('button');
      expect(option.getAttribute('tabindex')).toBeNull();
      expect(option.getAttribute('aria-selected')).toBe('false');

      option.focus();
      expect(document.activeElement).toBe(option);
    });
  });

  it('toggles a filter when an option is activated', () => {
    const onChange = renderBar();

    fireEvent.click(screen.getByRole('button', { name: /all function/i }));
    const option = within(screen.getByRole('listbox', { name: /function options/i }))
      .getByRole('option', { name: /Engineering/ });

    fireEvent.click(option);

    expect(onChange).toHaveBeenCalledWith({ functions: ['Engineering'] });
  });

  it('keeps the popover open across consecutive selections in a multi-select', () => {
    // Controlled wrapper: mirrors AppLayoutV2, which feeds the new filters back
    // down. FilterDropdown must keep its identity across that re-render, or its
    // `open` state resets and the popover closes after the first pick.
    function Controlled() {
      const [current, setCurrent] = React.useState<MetricFilters>(filters);
      return (
        <FilterBar
          filters={current}
          requisitions={requisitions}
          users={[]}
          onChange={(partial) => setCurrent((prev) => ({ ...prev, ...partial }))}
        />
      );
    }

    render(
      <DataMaskingProvider>
        <Controlled />
      </DataMaskingProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: /filters/i }));
    fireEvent.click(screen.getByRole('button', { name: /all function/i }));

    const getOptions = () =>
      within(screen.getByRole('listbox', { name: /function options/i })).getAllByRole('option');

    fireEvent.click(getOptions().find((o) => o.textContent?.includes('Engineering'))!);

    // Still open after the first pick
    const afterFirst = getOptions();
    expect(afterFirst.find((o) => o.textContent?.includes('Engineering'))!
      .getAttribute('aria-selected')).toBe('true');

    fireEvent.click(afterFirst.find((o) => o.textContent?.includes('Sales'))!);

    // Still open after the second pick, with both selected
    const afterSecond = getOptions();
    expect(
      afterSecond.filter((o) => o.getAttribute('aria-selected') === 'true').length
    ).toBe(2);
    expect(screen.getByRole('button', { name: /2 selected/i })).toBeTruthy();
  });

  describe('listbox arrow-key navigation', () => {
    function openFunctionList() {
      renderBar();
      fireEvent.click(screen.getByRole('button', { name: /all function/i }));
      const listbox = screen.getByRole('listbox', { name: /function options/i });
      return { listbox, options: within(listbox).getAllByRole('option') };
    }

    it('ArrowDown with focus outside the options lands on the first option', () => {
      const { listbox, options } = openFunctionList();
      // Radix parks focus on the popover content when it opens; from there the
      // first ArrowDown must select the first option, not skip it.
      (document.activeElement as HTMLElement | null)?.blur();
      fireEvent.keyDown(listbox, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(options[0]);
    });

    it('ArrowDown moves to the next option', () => {
      const { options } = openFunctionList();
      options[0].focus();
      fireEvent.keyDown(options[0], { key: 'ArrowDown' });
      expect(document.activeElement).toBe(options[1]);
    });

    it('ArrowDown wraps from the last option to the first', () => {
      const { options } = openFunctionList();
      const last = options[options.length - 1];
      last.focus();
      fireEvent.keyDown(last, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(options[0]);
    });

    it('ArrowUp wraps from the first option to the last', () => {
      const { options } = openFunctionList();
      options[0].focus();
      fireEvent.keyDown(options[0], { key: 'ArrowUp' });
      expect(document.activeElement).toBe(options[options.length - 1]);
    });

    it('Home and End jump to the ends', () => {
      const { options } = openFunctionList();
      options[0].focus();
      fireEvent.keyDown(options[0], { key: 'End' });
      expect(document.activeElement).toBe(options[options.length - 1]);

      fireEvent.keyDown(document.activeElement!, { key: 'Home' });
      expect(document.activeElement).toBe(options[0]);
    });

    it('prevents default so the popover does not scroll the page', () => {
      const { options } = openFunctionList();
      options[0].focus();
      const evt = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
      options[0].dispatchEvent(evt);
      expect(evt.defaultPrevented).toBe(true);
    });

    it('leaves other keys alone and keeps options in the tab order', () => {
      const { options } = openFunctionList();
      options[0].focus();
      fireEvent.keyDown(options[0], { key: 'ArrowLeft' });
      expect(document.activeElement).toBe(options[0]);
      options.forEach((o) => expect(o.getAttribute('tabindex')).toBeNull());
    });
  });

  it('uses theme tokens (no hardcoded dark palette) in the popover', () => {
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: /all function/i }));

    const listbox = screen.getByRole('listbox', { name: /function options/i });
    const popover = listbox.parentElement as HTMLElement;
    expect(popover.className).toContain('bg-popover');
    expect(popover.className).not.toMatch(/slate-|cyan-|gray-/);
  });
});

describe('FilterBar page-set window chip', () => {
  it('says the window is set on this page, in one grammar for every such page', () => {
    render(
      <DataMaskingProvider>
        <FilterBar filters={filters} requisitions={requisitions} users={[]} onChange={jest.fn()} windowLabel="Calendar week · Oct 5 – Oct 11, 2026" />
      </DataMaskingProvider>
    );
    const chip = screen.getByRole('button', { name: 'Dates: Calendar week · Oct 5 – Oct 11, 2026, set on this page' });
    expect(chip.textContent).toBe('Calendar week · Oct 5 – Oct 11, 2026 · set on this page');
  });

  it('leaves the master range chip as it was', () => {
    render(
      <DataMaskingProvider>
        <FilterBar filters={filters} requisitions={requisitions} users={[]} onChange={jest.fn()} />
      </DataMaskingProvider>
    );
    const chip = screen.getByRole('button', { name: /^Date range: / });
    expect(chip.textContent).not.toContain('set on this page');
  });
});
