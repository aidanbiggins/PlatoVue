// The filter bar used to invent people.
//
// `generateRealisticName()` hashed any recruiter or HM whose stored name was
// lowercase or contained an underscore into a name off a hard-coded list —
// "Sarah Chen", "Marcus Rodriguez". A leader filtering by recruiter was picking
// from fabricated people, and the same id produced a different-looking person
// than every other tab in the app showed. Data cannot lie: the stored value is
// what the user sees.

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { FilterBar, formatDisplayName } from '../FilterBar';
import type { MetricFilters } from '../../../types/metrics';
import type { Requisition, User } from '../../../types/entities';
import { UserRole } from '../../../types/entities';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';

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

/** The invented first/last names the old hash could produce. */
const FABRICATED = /Sarah|Marcus|Emily|Priya|Chen|Rodriguez|Watson|Sharma/;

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

function makeUser(overrides: Partial<User>): User {
  return {
    user_id: 'u1',
    name: null,
    role: UserRole.Recruiter,
    team: null,
    manager_user_id: null,
    email: null,
    ...overrides,
  } as User;
}

const filters: MetricFilters = {
  dateRange: { startDate: new Date('2026-01-01'), endDate: new Date('2026-03-01') },
  useWeighted: false,
  normalizeByLoad: false,
};

function renderBar(users: User[], requisitions: Requisition[]) {
  render(
    <DataMaskingProvider>
      <FilterBar
        filters={filters}
        requisitions={requisitions}
        users={users}
        onChange={jest.fn()}
      />
    </DataMaskingProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: /filters/i }));
}

describe('formatDisplayName', () => {
  it('returns a lowercase name verbatim', () => {
    expect(formatDisplayName('jordan reyes')).toBe('jordan reyes');
  });

  it('returns an underscored id verbatim', () => {
    expect(formatDisplayName('rec_1')).toBe('rec_1');
  });

  it('trims but does not rewrite', () => {
    expect(formatDisplayName('  ANA LOPEZ  ')).toBe('ANA LOPEZ');
  });

  it('reads the known no-owner placeholders as Unassigned', () => {
    expect(formatDisplayName('gh-recruiter-unknown')).toBe('Unassigned');
    expect(formatDisplayName('rec-unassigned')).toBe('Unassigned');
    expect(formatDisplayName('')).toBe('Unassigned');
    expect(formatDisplayName(null)).toBe('Unassigned');
  });

  it('never produces one of the old fabricated names', () => {
    // The old hash mapped these ids onto the hard-coded name list.
    ['rec_1', 'rec_2', 'jordan_reyes', 'anna', 'hm_7'].forEach((id) => {
      expect(formatDisplayName(id)).not.toMatch(FABRICATED);
    });
  });
});

describe('FilterBar recruiter and HM lists', () => {
  it('shows a lowercase stored name exactly as stored', () => {
    renderBar(
      [makeUser({ user_id: 'rec_1', name: 'jordan reyes', role: UserRole.Recruiter })],
      [makeReq({})]
    );

    fireEvent.click(screen.getByRole('button', { name: /all recruiters/i }));
    const listbox = screen.getByRole('listbox', { name: /recruiters options/i });
    const option = within(listbox).getAllByRole('option')[0];

    expect(option.textContent).toContain('jordan reyes');
    expect(option.textContent).not.toMatch(FABRICATED);
  });

  it('shows the raw id when a recruiter has no stored name', () => {
    renderBar([], [makeReq({ recruiter_id: 'rec_1' })]);

    fireEvent.click(screen.getByRole('button', { name: /all recruiters/i }));
    const listbox = screen.getByRole('listbox', { name: /recruiters options/i });

    expect(within(listbox).getAllByRole('option')[0].textContent).toContain('rec_1');
  });

  it('reads a placeholder hiring manager id as Unassigned', () => {
    renderBar([], [makeReq({ hiring_manager_id: 'gh-hm-unknown' })]);

    fireEvent.click(screen.getByRole('button', { name: /all hiring managers/i }));
    const listbox = screen.getByRole('listbox', { name: /hiring managers options/i });

    expect(within(listbox).getAllByRole('option')[0].textContent).toContain('Unassigned');
  });
});
