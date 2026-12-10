import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { OpenReqPortfolio } from '../OpenReqPortfolio';
import type { OpenReqRow } from '../../../services/openReqStatusService';
import { buildOpenReqPipelineEvidence } from '../../../services/openReqPipelineEvidence';
import { buildOpenReqInventory } from '../../../services/openReqStatusService';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Requisition } from '../../../types/entities';

// A phone: the cards compact (the hook is read at 768px).
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));

// The portfolio's pipeline cells read the store to name the requisition and
// owners on their evidence rows, and open the shared drawer. Both are mocked
// here so this suite keeps testing the table, not the dashboard provider.
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], users: [], events: [] } } }),
}));
jest.mock('../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../hooks/dashboardContextObject'),
  useDashboard: (...args: unknown[]) => jest.requireMock('../../../hooks/useDashboardContext').useDashboard(...args),
}));
const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({
  useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }),
}));

const row = {
  req: { req_id: 'req-1', req_number: 'JR101', req_title: 'Platform Engineer', function: 'Engineering', recruiter_id: 'recruiter-1', opened_at: new Date('2026-09-01') },
  managerIds: ['manager-1', 'manager-2'], remaining: 2, applications: Array.from({ length: 3 }, () => ({})),
  stages: [{ name: 'Native interview', canonical: 'ONSITE', count: 3 }],
  signals: [], condition: 'Unable to assess', lastActivity: { at: new Date('2026-09-11T12:00:00Z'), label: 'Interview completed' },
} as unknown as OpenReqRow;

const named = new Map([['manager-1', 'Ana Lee'], ['manager-2', 'Bo Chan'], ['recruiter-1', 'Cy Diaz']]);
const openMenu = () => fireEvent.keyDown(screen.getByRole('button', { name: 'More for Platform Engineer' }), { key: 'ArrowDown' });

beforeEach(() => { mockOpenEvidence.mockClear(); });

it('leads a phone card with the role and its next step, then the openings over the pipeline, then short reference lines', () => {
  const onSelect = jest.fn();
  render(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-10-23')} users={named} mask={name => name} onSelect={onSelect} onPerson={jest.fn()} onOpenPerson={jest.fn()} onOpenRole={jest.fn()} targetFor={() => ({ date: '2026-11-04', source: 'TTF SLA' })} />);
  // The title opens the role.
  fireEvent.click(screen.getByRole('button', { name: 'Platform Engineer' }));
  expect(onSelect).toHaveBeenLastCalledWith('req-1', 'overview');
  // The openings count still opens its rows, as on a wide row.
  const fill = screen.getByRole('button', { name: 'Opening evidence for JR101' });
  expect(fill.textContent).toBe('2 to fill');
  fireEvent.click(fill);
  expect(onSelect).toHaveBeenLastCalledWith('req-1', 'openings');
  // Then the req and team, the people on one line, the activity last.
  expect(screen.getByText('Engineering').closest('p')?.textContent).toBe('JR101 · Engineering');
  expect(screen.getByText(/^HM /).closest('p')?.textContent).toBe('HM Ana Lee, Bo Chan · Rec Cy Diaz');
  const activity = screen.getByText(/Open 52 days/).closest('p');
  expect(activity?.textContent).toContain('Sep 11');
  expect(activity?.textContent).toContain('Interview completed');
  expect(activity?.textContent).toContain('Target Nov 4');
  // The next step comes straight after the title, before the openings and the pipeline.
  const order = [screen.getByRole('button', { name: 'Platform Engineer' }), screen.getByRole('button', { name: 'Review stage history' }), fill, screen.getByText(/^HM /)];
  order.slice(1).forEach((node, index) => expect(order[index].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
});

it('keeps every link and filter a wide row has, in the card\'s More menu', async () => {
  const onSelect = jest.fn();
  const onPerson = jest.fn();
  const onOpenPerson = jest.fn();
  const onOpenRole = jest.fn();
  const onTarget = jest.fn();
  render(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-10-23')} users={named} mask={name => name} onSelect={onSelect} onPerson={onPerson} onOpenPerson={onOpenPerson} onOpenRole={onOpenRole} onTarget={onTarget} targetFor={() => ({ date: '2026-11-04', source: 'TTF SLA' })} />);
  openMenu();
  const menu = screen.getByRole('menu');
  expect(within(menu).getAllByRole('menuitem').map(item => item.textContent)).toEqual([
    'Role page', 'Edit target start (Nov 4)',
    "Open Ana Lee's page", "Only Ana Lee's roles",
    "Open Bo Chan's page", "Only Bo Chan's roles",
    "Open Cy Diaz's page", "Only Cy Diaz's roles",
  ]);
  // Each runs once the menu has closed and handed focus back.
  const choose = async (name: string, done: () => void) => {
    if (!screen.queryByRole('menu')) openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name }));
    await waitFor(done);
  };
  await choose("Only Cy Diaz's roles", () => expect(onPerson).toHaveBeenCalledWith('recruiter', 'recruiter-1'));
  await choose('Edit target start (Nov 4)', () => expect(onTarget).toHaveBeenCalledWith('req-1'));
  await choose("Open Ana Lee's page", () => expect(onOpenPerson).toHaveBeenCalledWith('hiringManager', 'manager-1'));
  await choose('Role page', () => expect(onOpenRole).toHaveBeenCalledWith('req-1'));
});

it('gives a shared link\'s card no More menu and keeps its fixed cells behind their fold', () => {
  render(<OpenReqPortfolio rows={[{ ...row, remaining: null }]} cutoff={new Date('2026-10-23')} users={named} mask={name => name} onSelect={jest.fn()} renderPipeline={() => <p>Shared cells</p>} />);
  // A shared link's fixed cells stay behind their fold, with no details switch.
  expect(screen.getByRole('button', { name: /^Pipeline · 3 active applications/ })).not.toBeNull();
  expect(screen.queryByRole('button', { name: /pipeline details for/ })).toBeNull();
  // It has no links, filters or target to hold, so there is no menu; its openings line still opens.
  expect(screen.queryByRole('button', { name: /^More for / })).toBeNull();
  expect(screen.getByRole('button', { name: 'Opening evidence for JR101' }).textContent).toBe('Openings unknown');
});

describe('the live pipeline on a phone card', () => {
  const req = { req_id: 'one', req_number: 'JR-1', req_title: 'Engineer', recruiter_id: 'rec-1', hiring_manager_id: 'hm-1', status: RequisitionStatus.Open } as Requisition;
  const person = (id: string, stage: string) => ({ candidate_id: id, req_id: 'one', disposition: CandidateDisposition.Active, current_stage: stage, current_stage_entered_at: new Date('2026-09-01') }) as Candidate;
  const people = [person('gh-app-1', 'SCREEN'), person('gh-app-2', 'SCREEN'), person('gh-app-3', 'ONSITE')];
  const cutoff = new Date('2026-09-12');
  const live = buildOpenReqInventory([req], people, [], DEFAULT_CONFIG, cutoff)[0];
  const evidence = buildOpenReqPipelineEvidence([req], people, [], DEFAULT_CONFIG, cutoff);

  it('shows the strip of boxes, and the switch beside the title swaps it for the full cells and back', () => {
    const onStage = jest.fn();
    render(<OpenReqPortfolio rows={[live]} cutoff={cutoff} users={new Map()} mask={name => name} onSelect={jest.fn()} evidenceFor={evidence} onStage={onStage} />);
    // The strip: one box per stage, each opening its stage, with no rates or marks.
    const screenBox = screen.getByRole('button', { name: /^Recruiter screen: 2 current \/ 2 ever reached/ });
    expect(screenBox.textContent).toBe('2');
    expect(screen.queryByRole('button', { name: /^Recruiter screen to HM screen/ })).toBeNull();
    fireEvent.click(screenBox);
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    // The switch: the full cells, one stage per row, with the ever-reached count and the line to the next stage.
    const toggle = screen.getByRole('button', { name: 'Show pipeline details for Engineer: rates, waits and gaps' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-label')).toBe('Hide pipeline details for Engineer: rates, waits and gaps');
    expect(screen.getByRole('list', { name: 'Pipeline for Engineer' })).not.toBeNull();
    expect(screen.getByRole('button', { name: /^Recruiter screen: 2 current \/ 2 ever reached/ }).textContent).toBe('2/2');
    expect(screen.getByRole('button', { name: /^Recruiter screen to HM screen/ })).not.toBeNull();
    fireEvent.click(toggle);
    expect(screen.queryByRole('list', { name: 'Pipeline for Engineer' })).toBeNull();
  });
});
