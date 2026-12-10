/**
 * A candidate's name opens their page in the app; the Greenhouse record is a
 * small mark of its own beside it. Where the page cannot be reached the label
 * is the Greenhouse link it always was: links off (a shared page, the
 * landing), outside a router, an id that may not travel in an address, inside
 * a button, inside an overlay that cannot close itself first, or on that very
 * page. A click on the name in a clickable row opens the page once, and an
 * overlay that closes itself does so before the page opens.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { CandidateLabel, CandidateNamesScope } from '../CandidateLabel';
import { EntityLinksOff } from '../EntityLink';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { DashboardContext } from '../../../../hooks/dashboardContextObject';

const mockUseAuth = jest.fn();
const mockUseCandidateNames = jest.fn();
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../../../hooks/useCandidateNames', () => ({ useCandidateNames: (...a: unknown[]) => mockUseCandidateNames(...a) }));
jest.mock('../../../../services/candidateNamesService', () => ({
  // The notice's own question is not this test's: it never answers.
  organizationHasCandidateNames: () => new Promise(() => {}),
  prefetchCandidateNames: () => undefined,
}));

const ID = 'gh-app-10000001';
const LABEL = 'Application 10000001';
let location = '';
let locationState: unknown = null;
function Probe() { const here = useLocation(); location = here.pathname; locationState = here.state; return null; }

function inApp(node: React.ReactNode, at = '/open-req-status') {
  localStorage.setItem('dataMaskingEnabled', 'false');
  return render(
    <DataMaskingProvider>
      <MemoryRouter initialEntries={[at]}>
        <Routes><Route path="*" element={<><CandidateNamesScope candidateIds={[ID]}>{node}</CandidateNamesScope><Probe /></>} /></Routes>
      </MemoryRouter>
    </DataMaskingProvider>,
  );
}

beforeEach(() => {
  location = '';
  locationState = null;
  mockUseAuth.mockReturnValue({ currentOrg: { id: 'org-1' }, userRole: 'member', candidateNameLevel: 'full', canViewCandidateNames: true });
  mockUseCandidateNames.mockReturnValue({ names: new Map(), status: 'ok', loading: false });
});

describe('CandidateLabel links in the app', () => {
  it('opens the candidate page from the name, with the Greenhouse record a separate mark', () => {
    inApp(<CandidateLabel candidateId={ID} atsCandidateId="77" from="Open req status" />);
    const greenhouse = screen.getByRole('link', { name: `Open ${LABEL} in Greenhouse` });
    expect(greenhouse.getAttribute('href')).toContain('application_id=10000001');
    expect(greenhouse.textContent).toBe('');
    fireEvent.click(screen.getByRole('button', { name: LABEL }));
    expect(location).toBe(`/candidates/${ID}`);
    expect(locationState).toEqual({ from: '/open-req-status', fromLabel: 'Open req status' });
  });

  it('opens the page once from a clickable row, without the row\'s own click', () => {
    const onRow = jest.fn();
    inApp(<table><tbody><tr onClick={onRow}><td><CandidateLabel candidateId={ID} atsCandidateId="77" /></td></tr></tbody></table>);
    fireEvent.click(screen.getByRole('button', { name: LABEL }));
    expect(location).toBe(`/candidates/${ID}`);
    expect(onRow).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('link', { name: `Open ${LABEL} in Greenhouse` }));
    expect(onRow).not.toHaveBeenCalled();
  });

  it('keeps the Greenhouse link where links are off, and on the candidate\'s own page', () => {
    const { unmount } = inApp(<EntityLinksOff><CandidateLabel candidateId={ID} atsCandidateId="77" /></EntityLinksOff>);
    expect(screen.queryByRole('button', { name: LABEL })).toBeNull();
    expect(screen.getByRole('link', { name: `Open ${LABEL} in Greenhouse` }).textContent).toContain(LABEL);
    unmount();
    inApp(<CandidateLabel candidateId={ID} atsCandidateId="77" />, `/candidates/${ID}`);
    expect(screen.queryByRole('button', { name: LABEL })).toBeNull();
    expect(screen.getByRole('link', { name: `Open ${LABEL} in Greenhouse` })).toBeTruthy();
  });

  it('prints an id that may not travel in an address as it always did, and nothing at all with link off', () => {
    const { unmount } = inApp(<CandidateLabel candidateId="person@example.com" />);
    expect(screen.queryByRole('button')).toBeNull();
    unmount();
    inApp(<CandidateLabel candidateId={ID} atsCandidateId="77" link={false} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(LABEL)).toBeTruthy();
  });

  it('never puts a button inside a button, nor leaves an overlay open over the page it opens', () => {
    const { unmount } = inApp(<button type="button"><CandidateLabel candidateId={ID} atsCandidateId="77" /></button>);
    expect(screen.queryByRole('button', { name: LABEL })).toBeNull();
    expect(screen.getByRole('link', { name: `Open ${LABEL} in Greenhouse` })).toBeTruthy();
    unmount();
    const r = inApp(<div role="dialog" aria-modal="true"><CandidateLabel candidateId={ID} atsCandidateId="77" /></div>);
    expect(screen.queryByRole('button', { name: LABEL })).toBeNull();
    r.unmount();
    // An overlay that closes itself first may link: it closes, then the page opens.
    const order: string[] = [];
    inApp(<div role="dialog" aria-modal="true"><CandidateLabel candidateId={ID} atsCandidateId="77" onOpenPage={() => order.push(`close at ${location}`)} /></div>);
    fireEvent.click(screen.getByRole('button', { name: LABEL }));
    expect(order).toEqual(['close at /open-req-status']);
    expect(location).toBe(`/candidates/${ID}`);
  });
});

describe('CandidateLabel and member access', () => {
  it('stays the Greenhouse link for a member who may not open candidate pages, and opens the page for one who may', () => {
    const asMember = (pages: string[]) => render(
      <DashboardContext.Provider value={{ state: { memberAccess: { pages, lockedFilters: null, hideOfferPay: false } } } as never}>
        <DataMaskingProvider>
          <MemoryRouter initialEntries={['/diagnose/recruiter']}>
            <CandidateNamesScope candidateIds={[ID]}><CandidateLabel candidateId={ID} atsCandidateId="77" /></CandidateNamesScope>
          </MemoryRouter>
        </DataMaskingProvider>
      </DashboardContext.Provider>,
    );
    localStorage.setItem('dataMaskingEnabled', 'false');
    const { unmount } = asMember(['group:command-center', 'diagnose:recruiter']);
    expect(screen.queryByRole('button', { name: LABEL })).toBeNull();
    expect(screen.getByRole('link', { name: `Open ${LABEL} in Greenhouse` }).textContent).toContain(LABEL);
    unmount();
    asMember(['diagnose:recruiter', 'tab:open-req-status']);
    expect(screen.getByRole('button', { name: LABEL })).toBeTruthy();
  });
});
