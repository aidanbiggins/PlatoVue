// A link from the Monday email: one email_link_opened, the next tab_view
// marked as reached by email, ?src and ?wk gone from the address, and the
// link's filters still applied (the shell's filter-to-URL write runs in the
// same flush and must not bring the two parameters back).
import React, { StrictMode, useEffect, useState } from 'react';
import { act, render } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { useEmailLinkLanding } from '../useEmailLinkLanding';
import { trackEvent } from '../../services/analyticsService';
import { takeNavVia, clearNavVia } from '../../services/tabViewPayload';
import { applyFiltersToSearch, readFiltersFromSearch } from '../../utils/urlState';
import { dropEmailLandingParams } from '../../../lib/emailLink';
import type { MetricFilters } from '../../types';

jest.mock('../../services/analyticsService', () => ({ trackEvent: jest.fn() }));

let seen: { pathname: string; search: string } = { pathname: '', search: '' };
let appliedFilters: Partial<MetricFilters> | null = null;

/** The shell's order: the landing, the mount-time filter read, then the filter-to-URL write. */
function Shell({ orgId }: { orgId: string | null }) {
  const location = useLocation();
  const navigate = useNavigate();
  useEmailLinkLanding(orgId);
  const [filters] = useState(() => ({ dateRange: undefined, ...readFiltersFromSearch(location.search) }) as unknown as MetricFilters);
  useEffect(() => { appliedFilters = readFiltersFromSearch(location.search); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const next = applyFiltersToSearch(dropEmailLandingParams(location.search), filters);
    const current = location.search.startsWith('?') ? location.search.slice(1) : location.search;
    if (next !== current) navigate({ pathname: location.pathname, search: next ? `?${next}` : '' }, { replace: true });
  }, [filters, location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  seen = { pathname: location.pathname, search: location.search };
  return null;
}

function mount(url: string, orgId: string | null, strict = false) {
  const tree = <MemoryRouter initialEntries={[url]}><Shell orgId={orgId} /></MemoryRouter>;
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

beforeEach(() => {
  jest.mocked(trackEvent).mockReset();
  clearNavVia();
  appliedFilters = null;
});

it('records one email_link_opened with the week and the kind of page, never the address', () => {
  mount('/open-req-status/req-42?src=weekly_email&wk=2026-12-14', 'org-1', true);
  expect(trackEvent).toHaveBeenCalledTimes(1);
  expect(trackEvent).toHaveBeenCalledWith('email_link_opened', { wk: '2026-12-14', path_kind: 'role' });
  expect(JSON.stringify(jest.mocked(trackEvent).mock.calls)).not.toContain('req-42');
});

it('drops src and wk and keeps the filters and every other parameter', () => {
  mount('/command-center?src=weekly_email&wk=2026-12-14&businessUnits=BETA&workspace=org-1', 'org-1');
  const params = new URLSearchParams(seen.search);
  expect(params.has('src')).toBe(false);
  expect(params.has('wk')).toBe(false);
  expect(params.getAll('businessUnits')).toEqual(['BETA']);
  expect(params.get('workspace')).toBe('org-1');
  expect(seen.pathname).toBe('/command-center');
  // The link's filters were read on the first render, before the strip.
  expect(appliedFilters?.businessUnits).toEqual(['BETA']);
  expect(trackEvent).toHaveBeenCalledWith('email_link_opened', { wk: '2026-12-14', path_kind: 'command_center' });
});

it('marks the next tab_view of that screen as reached by email', () => {
  mount('/open-req-status/req-42?src=weekly_email&wk=2026-12-14', 'org-1');
  expect(takeNavVia('/open-req-status/req-42')).toBe('email');
  // One-shot: the marker is used up.
  expect(takeNavVia('/open-req-status/req-42')).toBe('link');
});

it('waits for the workspace, then records once with the week read on the first render', () => {
  const view = mount('/open-req-status/req-42?src=weekly_email&wk=2026-12-14', null);
  expect(trackEvent).not.toHaveBeenCalled();
  // The filter write has already dropped the parameters; the landing kept what it read.
  expect(new URLSearchParams(seen.search).has('src')).toBe(false);
  act(() => {
    view.rerender(<MemoryRouter initialEntries={['/open-req-status/req-42?src=weekly_email&wk=2026-12-14']}><Shell orgId="org-1" /></MemoryRouter>);
  });
  expect(trackEvent).toHaveBeenCalledTimes(1);
  expect(trackEvent).toHaveBeenCalledWith('email_link_opened', { wk: '2026-12-14', path_kind: 'role' });
  view.rerender(<MemoryRouter initialEntries={['/open-req-status/req-42']}><Shell orgId="org-2" /></MemoryRouter>);
  expect(trackEvent).toHaveBeenCalledTimes(1);
});

it('records nothing for an ordinary link', () => {
  mount('/command-center?businessUnits=BETA&src=share', 'org-1');
  expect(trackEvent).not.toHaveBeenCalled();
  expect(new URLSearchParams(seen.search).get('src')).toBe('share');
  expect(takeNavVia('/command-center')).toBe('link');
});
