/**
 * The requisition record lists (Zombie reqs, Stalled reqs, Open reqs,
 * Pipeline coverage) open in Greenhouse.
 *
 * A row that says "30+ days inactive" can only be acted on in the ATS, so the
 * Req ID carries the link to the job dashboard on the org's own Greenhouse
 * host. A requisition that did not come from Greenhouse prints its id alone —
 * no guessed URL.
 *
 * Candidate rows carry ids only. The cell resolves a name at render, through
 * <CandidateLabel>, for an account with the View candidate names grant, and
 * prints the truthful id-derived label for everyone else. The link back to the
 * application is the same either way.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { DataDrillDownModal, buildReqsRecords, buildPipelineCoverageRecords, buildHiresRecords } from '../DataDrillDownModal';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { configureAtsLinks } from '../../../services/atsLinks';
import { RequisitionStatus } from '../../../types';
import type { Candidate, Requisition, User } from '../../../types';

const mockUseAuth = jest.fn();
const mockResolveCandidateNames = jest.fn();
const mockOrganizationHasCandidateNames = jest.fn();
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: (...args: unknown[]) => mockResolveCandidateNames(...args),
  organizationHasCandidateNames: (...args: unknown[]) => mockOrganizationHasCandidateNames(...args),
}));

const ORG = '10000000-0000-0000-0000-000000000001';
/** Appears only when the protected store hands it to a permitted viewer. */
const CANARY = 'Zelda Fixture-Private';

const users = [{ user_id: 'rec-1', name: 'Rita Recruiter' }, { user_id: 'hm-1', name: 'Hal Manager' }] as unknown as User[];

const req = (overrides: Partial<Requisition>) => ({
  req_id: 'gh-job-4000001',
  req_number: 'JR900005',
  req_title: 'Help Desk Analyst I',
  recruiter_id: 'rec-1',
  hiring_manager_id: 'hm-1',
  status: RequisitionStatus.Open,
  level: 'IC2',
  opened_at: new Date('2026-01-10T00:00:00.000Z'),
  closed_at: null,
  ...overrides,
}) as unknown as Requisition;

const greenhouseReq = req({});
const csvReq = req({ req_id: 'REQ-1', req_number: null, req_title: 'Imported from a CSV' });

/** The candidate cell applies the "Mask data" setting, so it needs the provider the app gives it. */
const renderModal = (ui: React.ReactElement) => render(<DataMaskingProvider>{ui}</DataMaskingProvider>);

beforeEach(() => {
  configureAtsLinks({ greenhouseAppHost: 'app2.greenhouse.io' });
  localStorage.removeItem('dataMaskingEnabled');
  // A plain member: no grant, so the store is never asked.
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: false });
  mockOrganizationHasCandidateNames.mockResolvedValue(false);
  mockResolveCandidateNames.mockResolvedValue({ names: new Map(), status: 'ok' });
});
afterEach(() => configureAtsLinks({ greenhouseAppHost: null }));

it('links a zombie requisition row to its Greenhouse job on the org host', () => {
  renderModal(
    <DataDrillDownModal
      isOpen
      onClose={() => {}}
      title="Zombie Requisitions (30+ days inactive)"
      type="zombieReqs"
      records={buildReqsRecords([greenhouseReq, csvReq], users)}
    />
  );

  const link = screen.getByRole('link', { name: 'Open JR900005 in Greenhouse' }) as HTMLAnchorElement;
  expect(link.getAttribute('href')).toBe('https://app2.greenhouse.io/sdash/4000001');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  // A one-line text link with a small mark, tall enough to tap; never a
  // separate icon that wraps onto its own line.
  expect(link.className).toContain('min-h-[44px]');
  expect(link.className).toContain('whitespace-nowrap');

  // The row still prints the company's own number, linked or not.
  expect(screen.getByText('JR900005')).not.toBeNull();
  expect(screen.getByText('REQ-1')).not.toBeNull();
  expect(screen.getAllByRole('link')).toHaveLength(1);
});

it('leaves the row click alone: opening the ATS does not select the row', () => {
  const onRowClick = jest.fn();
  renderModal(
    <div onClick={onRowClick}>
      <DataDrillDownModal
        isOpen
        onClose={() => {}}
        title="Zombie Requisitions (30+ days inactive)"
        type="zombieReqs"
        records={buildReqsRecords([greenhouseReq], users)}
      />
    </div>
  );

  const link = screen.getByRole('link', { name: 'Open JR900005 in Greenhouse' });
  link.addEventListener('click', event => event.preventDefault());
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(onRowClick).not.toHaveBeenCalled();
});

it('links the requisition in the pipeline coverage list too', () => {
  renderModal(
    <DataDrillDownModal
      isOpen
      onClose={() => {}}
      title="Pipeline coverage"
      type="pipelineCoverage"
      records={buildPipelineCoverageRecords([greenhouseReq, csvReq], [], users)}
    />
  );

  expect((screen.getByRole('link', { name: 'Open JR900005 in Greenhouse' }) as HTMLAnchorElement).getAttribute('href'))
    .toBe('https://app2.greenhouse.io/sdash/4000001');
  expect(screen.getAllByRole('link')).toHaveLength(1);
});

/** A hire row as the browser loads it: ids only, no name field at all. */
const hire = (overrides: Partial<Candidate>): Candidate => ({
  candidate_id: 'gh-app-900000117004',
  ats_candidate_id: '55512345',
  req_id: 'gh-job-4000001',
  hired_at: new Date('2026-09-11T00:00:00.000Z'),
  applied_at: new Date('2026-07-16T00:00:00.000Z'),
  disposition: 'Hired',
  current_stage: 'HIRED',
  source: 'Sourced',
  ...overrides,
}) as unknown as Candidate;

/** An id-less CSV row gets a synthetic id, never one made from a name. */
const csvHire = hire({ candidate_id: 'synth_cand_REQ-1_row_3', ats_candidate_id: null });

const GH_APPLICATION_URL = 'https://app2.greenhouse.io/people/55512345?application_id=900000117004';

/** Links to a Greenhouse person record. A hires row also links its Req ID to the job; those are not counted here. */
const applicationLinks = () =>
  screen.getAllByRole('link').filter((a) => (a.getAttribute('href') ?? '').includes('/people/'));

it('links every candidate row back to its Greenhouse application, and prints the truthful label without a name', () => {
  renderModal(
    <DataDrillDownModal
      isOpen
      onClose={() => {}}
      title="Hires"
      type="hires"
      records={buildHiresRecords([hire({}), csvHire], [greenhouseReq], users)}
    />,
  );
  const link = screen.getByRole('link', { name: 'Open Application 900000117004 in Greenhouse' }) as HTMLAnchorElement;
  expect(link.getAttribute('href')).toBe(GH_APPLICATION_URL);
  expect(link.getAttribute('target')).toBe('_blank');
  expect(screen.getByText('Application 900000117004')).toBeTruthy();

  // A CSV row has no Greenhouse person: the id as it is (never a name guessed
  // from it), and no guessed link.
  expect(screen.getByText('synth_cand_REQ-1_row_3')).toBeTruthy();
  expect(screen.queryByRole('link', { name: /synth_cand_REQ-1_row_3/ })).toBeNull();
  expect(applicationLinks()).toHaveLength(1);

  // A member without the grant never asks the name store.
  expect(mockResolveCandidateNames).not.toHaveBeenCalled();
});

it('shows the stored name to a permitted account, on the same application link', async () => {
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true });
  mockResolveCandidateNames.mockResolvedValue({ names: new Map([['gh-app-900000117004', CANARY]]), status: 'ok' });

  renderModal(
    <DataDrillDownModal
      isOpen
      onClose={() => {}}
      title="Hires"
      type="hires"
      records={buildHiresRecords([hire({}), csvHire], [greenhouseReq], users)}
    />,
  );

  await waitFor(() => expect(screen.getByText(CANARY)).toBeTruthy());
  const link = screen.getByRole('link', { name: `Open ${CANARY} in Greenhouse` }) as HTMLAnchorElement;
  expect(link.getAttribute('href')).toBe(GH_APPLICATION_URL);
  expect(applicationLinks()).toHaveLength(1);

  // The store was asked once, for the ids on this page; a row it holds no
  // name for keeps its id.
  expect(mockResolveCandidateNames).toHaveBeenCalledTimes(1);
  expect(mockResolveCandidateNames).toHaveBeenCalledWith(ORG, ['gh-app-900000117004', 'synth_cand_REQ-1_row_3'], expect.anything());
  expect(screen.getByText('synth_cand_REQ-1_row_3')).toBeTruthy();
});

const manyHires = () =>
  Array.from({ length: 120 }, (_, i) => hire({ candidate_id: `gh-app-${1000 + i}`, ats_candidate_id: String(2000 + i) }));

it('starts a new drill-down on its first page, even after paging through a long one', () => {
  const many = manyHires();
  const view = renderModal(
    <DataDrillDownModal isOpen onClose={() => {}} title="Hires" type="hires" records={buildHiresRecords(many, [greenhouseReq], users)} />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Next/ }));
  expect(screen.getByText(/Showing 51-100 of 120 records/)).toBeTruthy();
  view.rerender(
    <DataMaskingProvider>
      <DataDrillDownModal isOpen onClose={() => {}} title="Stalled" type="hires" records={buildHiresRecords(many.slice(0, 4), [greenhouseReq], users)} />
    </DataMaskingProvider>,
  );
  expect(screen.getByText(/Showing 1-4 of 4 records/)).toBeTruthy();
});

it('resolves names for the page on screen, never for every record', async () => {
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true });

  renderModal(
    <DataDrillDownModal isOpen onClose={() => {}} title="Hires" type="hires" records={buildHiresRecords(manyHires(), [greenhouseReq], users)} />,
  );

  await waitFor(() => expect(mockResolveCandidateNames).toHaveBeenCalledTimes(1));
  const firstPage: string[] = mockResolveCandidateNames.mock.calls[0][1];
  expect(firstPage).toHaveLength(50);

  fireEvent.click(screen.getByRole('button', { name: /Next/ }));
  await waitFor(() => expect(mockResolveCandidateNames).toHaveBeenCalledTimes(2));
  const secondPage: string[] = mockResolveCandidateNames.mock.calls[1][1];
  expect(secondPage).toHaveLength(50);
  expect(secondPage.some((id) => firstPage.includes(id))).toBe(false);
});
