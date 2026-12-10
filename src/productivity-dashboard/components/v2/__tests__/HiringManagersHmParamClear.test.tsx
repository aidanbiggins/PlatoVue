// The leaderboard's pick is the master Hiring managers filter (owner
// 2026-10-31: "one way to narrow"). A pick writes it through the filter bar's
// setter (updateFilters), so the member's locks apply; the leaderboard keeps
// listing every manager in the other filters, so a second pick is always
// there. An old link to one hiring manager (?hm=) goes to that person's own
// page in place of the entry, never touching the filter. The chip says
// "Showing:" for one hiring manager and "Comparing:" for two or more.

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from 'react-router-dom';

import { HiringManagersTabV2 } from '../HiringManagersTabV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import { Requisition, RequisitionStatus, User, UserRole } from '../../../types/entities';
import type { MetricFilters } from '../../../types/metrics';
import type { HMRollup } from '../../../types/hmTypes';
import { applyFilterLock, type MemberAccess } from '../../../services/memberAccessService';
import { applyFiltersToSearch } from '../../../utils/urlState';
import { NO_HIRING_MANAGERS } from '../../../services/hiringManagerTree';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');
const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

const req = (id: string, hm: string): Requisition => ({
  req_id: id,
  req_number: id,
  req_title: 'Role',
  recruiter_id: 'rec_1',
  hiring_manager_id: hm,
  status: RequisitionStatus.Open,
  opened_at: new Date(NOW.getTime() - 200 * DAY),
  closed_at: null,
} as Requisition);

const USERS: User[] = [
  { user_id: 'rec_1', name: 'Rec One', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null },
  { user_id: 'hm_a', name: 'Ada Manager', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null },
  { user_id: 'hm_b', name: 'Bo Manager', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null },
];

jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
// The overview toggles the pick and lists what it was handed; the other
// sub-tabs are not under test.
jest.mock('../HMOverviewV2', () => ({
  HMOverviewV2: ({ onToggleHM, hmRollups, selectedHmUserIds, canPick }: {
    onToggleHM: (id: string) => void; hmRollups: HMRollup[]; selectedHmUserIds: Set<string>; canPick?: boolean;
  }) => (
    <div>
      <p>rows: {hmRollups.map(h => h.hmUserId).join(',')}</p>
      <p>marked: {hmRollups.filter(h => selectedHmUserIds.has(h.hmUserId)).map(h => h.hmUserId).join(',')}</p>
      <p>{canPick === false ? 'rows do not pick' : 'rows pick'}</p>
      <button type="button" onClick={() => onToggleHM('hm_a')}>toggle a</button>
      <button type="button" onClick={() => onToggleHM('hm_b')}>toggle b</button>
    </div>
  ),
}));
jest.mock('../HMScorecardV2', () => ({ HMScorecardV2: () => null }));
jest.mock('../HMActionQueueV2', () => ({ HMActionQueueV2: () => null }));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');

/**
 * The master filters, held the way the dashboard reducer holds them:
 * updateFilters merges, then the member's lock overwrites what it fixes.
 */
const FiltersContext = React.createContext<{ filters: MetricFilters; update: (p: Partial<MetricFilters>) => void; access: MemberAccess | null } | null>(null);
let lastFilters: MetricFilters = FILTERS;
let updateCalls = 0;
function FiltersHarness({ initial, access, children }: { initial: MetricFilters; access: MemberAccess | null; children: React.ReactNode }) {
  const [filters, setFilters] = React.useState(() => applyFilterLock(initial, access?.lockedFilters));
  const update = React.useCallback((p: Partial<MetricFilters>) => {
    updateCalls += 1;
    setFilters(f => applyFilterLock({ ...f, ...p }, access?.lockedFilters));
  }, [access]);
  lastFilters = filters;
  return <FiltersContext.Provider value={{ filters, update, access }}>{children}</FiltersContext.Provider>;
}

let lastSearch = '';
let lastPath = '';
let lastNavigation = '';
function LocationProbe() {
  const location = useLocation();
  lastSearch = location.search;
  lastPath = location.pathname;
  lastNavigation = useNavigationType();
  return null;
}

/**
 * What AppLayoutV2 does around the page: when the filters change, the
 * address follows them (?hms=), replacing, from the address as it then is.
 * A parent, so its effect runs after the page's, as the shell's does.
 */
function ShellUrlSync({ children }: { children: React.ReactNode }) {
  const { filters } = React.useContext(FiltersContext)!;
  const location = useLocation();
  const navigate = useNavigate();
  React.useEffect(() => {
    const next = applyFiltersToSearch(location.search, filters);
    const current = location.search.startsWith('?') ? location.search.slice(1) : location.search;
    if (next === current) return;
    navigate({ pathname: location.pathname, search: next ? `?${next}` : '' }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, location.pathname]);
  return <>{children}</>;
}

function renderAt(search: string, initial: MetricFilters = FILTERS, access: MemberAccess | null = null, shell = false) {
  const page = <HiringManagersTabV2 />;
  return render(
    <MemoryRouter initialEntries={[`/diagnose/hiring-managers${search}`]}>
      <FiltersHarness initial={initial} access={access}>
        {shell ? <ShellUrlSync>{page}</ShellUrlSync> : page}
      </FiltersHarness>
      <LocationProbe />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  lastFilters = FILTERS;
  updateCalls = 0;
  useDashboard.mockImplementation(() => {
    const ctx = React.useContext(FiltersContext)!;
    return {
      state: {
        dataStore: {
          requisitions: [req('R_a', 'hm_a'), req('R_b', 'hm_b')],
          candidates: [],
          events: [],
          users: USERS,
          config: DEFAULT_CONFIG,
          lastImportAt: NOW,
        },
        filters: ctx.filters,
        memberAccess: ctx.access ?? undefined,
        isLoading: false,
        workerCCDone: true,
      },
      updateFilters: ctx.update,
    };
  });
});

describe('Hiring managers: the pick is the master filter', () => {
  it('writes each pick to the Hiring managers filter and clears it when the last is unpicked', () => {
    renderAt('?keep=1');
    fireEvent.click(screen.getByRole('button', { name: 'toggle a' }));
    expect(lastFilters.hiringManagerIds).toEqual(['hm_a']);
    expect(screen.getByText('Showing:')).toBeTruthy();
    expect(screen.getByText('Ada Manager')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'toggle b' }));
    expect(lastFilters.hiringManagerIds).toEqual(['hm_a', 'hm_b']);
    expect(screen.getByText('Comparing:')).toBeTruthy();
    expect(screen.getByText('2 HMs')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'toggle a' }));
    expect(lastFilters.hiringManagerIds).toEqual(['hm_b']);
    fireEvent.click(screen.getByRole('button', { name: 'toggle b' }));
    expect(lastFilters.hiringManagerIds).toBeUndefined();
    expect(screen.queryByText('Showing:')).toBeNull();
    // The page keeps no address of its own for the pick: the filter's ?hms=
    // is written by the app shell, and other params stay.
    expect(lastSearch).toBe('?keep=1');
  });

  it('keeps listing every manager after a pick and marks the picked one; the views narrow', () => {
    renderAt('');
    fireEvent.click(screen.getByRole('button', { name: 'toggle a' }));
    expect(screen.getByText('rows: hm_a,hm_b')).toBeTruthy();
    expect(screen.getByText('marked: hm_a')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Overview/ }).textContent).toBe('Overview · 2');
    expect(screen.getByRole('button', { name: /Req scorecard/ }).textContent).toBe('Req scorecard · 1');
  });

  it('reads a Hiring managers filter set on another page the same way', () => {
    renderAt('', { ...FILTERS, hiringManagerIds: ['hm_b'] });
    expect(screen.getByText('rows: hm_a,hm_b')).toBeTruthy();
    expect(screen.getByText('marked: hm_b')).toBeTruthy();
    expect(screen.getByText('Bo Manager')).toBeTruthy();
  });

  it('keeps managers picked elsewhere who have no req here, and says when none of the picked has one', () => {
    renderAt('', { ...FILTERS, hiringManagerIds: ['hm_gone'] });
    expect(screen.getByText('No reqs for the selected HMs')).toBeTruthy();
    expect(screen.getByText('marked:')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'toggle a' }));
    expect(lastFilters.hiringManagerIds).toEqual(['hm_gone', 'hm_a']);
    expect(screen.getByText('Showing:')).toBeTruthy();
  });

  it('reads the filter bar\'s "no one" marker as a filter that matches no one, and a pick replaces it', () => {
    // Unchecking every manager in the filter bar leaves NO_HIRING_MANAGERS:
    // every other page shows nothing, so this one does not show everyone.
    renderAt('', { ...FILTERS, hiringManagerIds: [NO_HIRING_MANAGERS] });
    expect(screen.getByText('No reqs for the selected HMs')).toBeTruthy();
    expect(screen.getByText('rows: hm_a,hm_b')).toBeTruthy();
    expect(screen.getByText('marked:')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Req scorecard/ }).textContent).toBe('Req scorecard · 0');
    fireEvent.click(screen.getByRole('button', { name: 'toggle a' }));
    expect(lastFilters.hiringManagerIds).toEqual(['hm_a']);
    expect(screen.getByText('Showing:')).toBeTruthy();
  });

  it('clears the filter from the chip', () => {
    renderAt('', { ...FILTERS, hiringManagerIds: ['hm_a'] });
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(lastFilters.hiringManagerIds).toBeUndefined();
    expect(screen.queryByText('Showing:')).toBeNull();
  });
});

describe('Hiring managers ?hm= link', () => {
  it('goes to the hiring manager\'s own page in place of this entry, keeping the other parameters and leaving the filter alone', () => {
    renderAt('?hm=hm_a&tab=overview&keep=1');
    expect(lastPath).toBe('/diagnose/hiring-managers/hm_a');
    expect(lastNavigation).toBe('REPLACE');
    const params = new URLSearchParams(lastSearch);
    expect(params.has('hm')).toBe(false);
    expect(params.has('tab')).toBe(false);
    expect(params.get('keep')).toBe('1');
    expect(updateCalls).toBe(0);
    expect(lastFilters.hiringManagerIds).toBeUndefined();
  });

  it('sends an id with no req here to that page too (the page says it is not found)', () => {
    renderAt('?hm=hm_gone');
    expect(lastPath).toBe('/diagnose/hiring-managers/hm_gone');
    expect(updateCalls).toBe(0);
  });

  it('opens the view ?tab= names with no ?hm= (ia-16: the Where to start link to Pending actions)', () => {
    const { unmount } = renderAt('?tab=actions');
    expect(screen.getByRole('button', { name: /Pending actions/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Showing:')).toBeNull();
    unmount();
    renderAt('?tab=overview');
    expect(screen.getByRole('button', { name: /Overview/ }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('Hiring managers with the filter locked by an admin', () => {
  const locked: MemberAccess = { pages: null, lockedFilters: { hiringManagerIds: ['hm_a'] }, hideOfferPay: false };

  it('lists only the locked managers, and rows do not pick', () => {
    renderAt('', FILTERS, locked);
    expect(screen.getByText('rows: hm_a')).toBeTruthy();
    expect(screen.getByText('rows do not pick')).toBeTruthy();
    // Nothing is "picked" (the lock is not a pick), so no chip and no Clear.
    expect(screen.getByText('marked:')).toBeTruthy();
    expect(screen.queryByText('Showing:')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear selection' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'toggle b' }));
    expect(updateCalls).toBe(0);
    expect(lastFilters.hiringManagerIds).toEqual(['hm_a']);
  });

  it('sends a ?hm= link to that person\'s page without writing the filter', () => {
    renderAt('?hm=hm_a', FILTERS, locked);
    expect(updateCalls).toBe(0);
    expect(lastPath).toBe('/diagnose/hiring-managers/hm_a');
  });
});
