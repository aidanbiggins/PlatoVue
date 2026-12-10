/**
 * Hiring managers on a phone. One picker under the question holds every view
 * of the page (Overview, Req scorecard, Pending actions, with their counts)
 * and HM friction, the view folded into it; the fold draws no switch of its
 * own above the header. Who the page shows after a leaderboard pick (the
 * master Hiring managers filter) is said once, in a floating bar, on every
 * view the pick narrows.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

import { HiringManagersTabV2 } from '../HiringManagersTabV2';
import { FoldedViews } from '../FoldedViews';
import { HMViewPicker } from '../hmShared';
import { DEFAULT_CONFIG } from '../../../types/config';
import { Requisition, RequisitionStatus, User, UserRole } from '../../../types/entities';
import type { MetricFilters } from '../../../types/metrics';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../HMOverviewV2', () => ({
  HMOverviewV2: ({ onToggleHM }: { onToggleHM: (id: string) => void }) => (
    <div>
      <p>overview view</p>
      <button type="button" onClick={() => onToggleHM('hm_a')}>toggle a</button>
      <button type="button" onClick={() => onToggleHM('hm_b')}>toggle b</button>
    </div>
  ),
}));
jest.mock('../HMScorecardV2', () => ({ HMScorecardV2: () => <p>scorecard view</p> }));
jest.mock('../HMActionQueueV2', () => ({ HMActionQueueV2: () => <p>actions view</p> }));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = jest.requireMock('../../../hooks/useDashboardContext') as { useDashboard: jest.Mock };

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');
const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};
const req = (id: string, hm: string): Requisition => ({
  req_id: id, req_number: id, req_title: 'Role', recruiter_id: 'rec_1', hiring_manager_id: hm,
  status: RequisitionStatus.Open, opened_at: new Date(NOW.getTime() - 200 * DAY), closed_at: null,
} as Requisition);
const USERS: User[] = [
  { user_id: 'rec_1', name: 'Rec One', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null },
  { user_id: 'hm_a', name: 'Manager A', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null },
  { user_id: 'hm_b', name: 'Manager B', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null },
];

/** The master filters, held as the dashboard holds them: updateFilters merges. */
const FiltersContext = React.createContext<{ filters: MetricFilters; update: (p: Partial<MetricFilters>) => void } | null>(null);
function FiltersHarness({ children }: { children: React.ReactNode }) {
  const [filters, setFilters] = React.useState(FILTERS);
  const update = React.useCallback((p: Partial<MetricFilters>) => setFilters(f => ({ ...f, ...p })), []);
  return <FiltersContext.Provider value={{ filters, update }}>{children}</FiltersContext.Provider>;
}

let here = '';
let herePath = '';
function Where() {
  const location = useLocation();
  here = location.search;
  herePath = location.pathname;
  return null;
}

/** The fold as DiagnoseTabV2 draws it; HM friction stands in as its question and picker. */
function renderAt(search: string, path = '/diagnose/hiring-managers', initial?: 'friction') {
  return render(
    <MemoryRouter initialEntries={[`${path}${search}`]}>
      <FiltersHarness>
      <Routes>
        <Route
          path="*"
          element={(
            <>
              <FoldedViews
                ariaLabel="Hiring managers view"
                views={[{ value: 'managers', label: 'Hiring managers' }, { value: 'friction', label: 'HM friction' }]}
                initial={initial}
                phonePicker
              >
                {view => (view === 'friction'
                  ? <section><p>How long do hiring managers take?</p><HMViewPicker /><p>friction view</p></section>
                  : <HiringManagersTabV2 />)}
              </FoldedViews>
              <Where />
            </>
          )}
        />
      </Routes>
      </FiltersHarness>
    </MemoryRouter>,
  );
}

const picker = () => screen.getByRole('combobox', { name: 'View' });
function choose(label: RegExp | string) {
  fireEvent.click(picker());
  fireEvent.click(screen.getByRole('option', { name: label }));
}

beforeAll(() => {
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
});

beforeEach(() => {
  useDashboard.mockImplementation(() => {
    const ctx = React.useContext(FiltersContext)!;
    return {
      state: {
        dataStore: { requisitions: [req('R_a', 'hm_a'), req('R_b', 'hm_b')], candidates: [], events: [], users: USERS, config: DEFAULT_CONFIG, lastImportAt: NOW },
        filters: ctx.filters,
        isLoading: false,
        workerCCDone: true,
      },
      updateFilters: ctx.update,
    };
  });
});

describe('Hiring managers on a phone', () => {
  it('has one picker under the question, with the counts and HM friction, and no switch above the header', () => {
    renderAt('');
    expect(screen.queryByRole('group', { name: 'Hiring managers view' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Hiring manager views' })).toBeNull();
    expect(picker().textContent).toContain('Overview · 2');
    fireEvent.click(picker());
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual([
      'Overview · 2', 'Req scorecard · 2', 'Pending actions · 0', 'HM friction',
    ]);
  });

  it('switches a sub-view in place and keeps it in the address', () => {
    renderAt('?keep=1');
    choose(/^Pending actions/);
    expect(screen.getByText('actions view')).toBeTruthy();
    const params = new URLSearchParams(here);
    expect(params.get('tab')).toBe('actions');
    expect(params.get('keep')).toBe('1');
  });

  it('goes to HM friction and back to Req scorecard in one step each, and a reload lands there', () => {
    const { unmount } = renderAt('?keep=1');
    choose('HM friction');
    expect(screen.getByText('friction view')).toBeTruthy();
    expect(new URLSearchParams(here).get('view')).toBe('friction');
    choose(/^Req scorecard/);
    expect(screen.getByText('scorecard view')).toBeTruthy();
    const params = new URLSearchParams(here);
    expect(params.has('view')).toBe(false);
    expect(params.get('tab')).toBe('scorecard');
    expect(params.get('keep')).toBe('1');
    const reload = here;
    unmount();
    renderAt(reload);
    expect(screen.getByText('scorecard view')).toBeTruthy();
  });

  it('leaves HM friction opened with no ?view= (an in-app sub-view link)', () => {
    renderAt('', '/diagnose/hm-friction', 'friction');
    expect(screen.getByText('friction view')).toBeTruthy();
    choose(/^Pending actions/);
    expect(screen.getByText('actions view')).toBeTruthy();
  });

  it('keeps a ?hm= link working from HM friction: opening the managers view goes to that person\'s page', () => {
    renderAt('?view=friction&hm=hm_a');
    choose(/^Overview/);
    expect(herePath).toBe('/diagnose/hiring-managers/hm_a');
    expect(new URLSearchParams(here).has('view')).toBe(false);
  });

  it('says who is shown once, in the floating bar, on every view the pick narrows', () => {
    renderAt('');
    fireEvent.click(screen.getByRole('button', { name: 'toggle a' }));
    // No chip by the picker; the bar is the one place, with its Clear.
    expect(screen.queryByText('Showing:')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear selection' })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Showing Manager AClear');
    choose(/^Pending actions/);
    expect(screen.getByRole('status').textContent).toBe('Showing Manager AClear');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(new URLSearchParams(here).has('hm')).toBe(false);
  });

  it('sends a linked hiring manager with no reqs here to their page too, which says so', () => {
    renderAt('?hm=hm_gone');
    expect(herePath).toBe('/diagnose/hiring-managers/hm_gone');
  });
});
