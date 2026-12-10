/**
 * The role detail as a phone sheet, from the keyboard. The section tabs are
 * pinned under the sheet's title, above its body, so in the page's order the
 * body's first stops (its scroll box, the Greenhouse link, Open full page and
 * the two tiles) sit between the tabs and their panel. Tab from the tabs
 * lands on the shown panel and Shift+Tab from the panel returns to its tab,
 * as the WAI-ARIA tabs pattern has it; the stops in between follow the
 * panel's own, so a full turn of Tab still reaches every one.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { OpenReqDetail } from '../OpenReqDetail';
import { buildOpenReqInventory } from '../../../services/openReqStatusService';
import { buildOpenReqPipelineEvidence } from '../../../services/openReqPipelineEvidence';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Requisition } from '../../../types/entities';
import { focusableElements } from '../../../hooks/useFocusTrap';

jest.mock('../../common/overlay/useSheetMode', () => ({
  ...jest.requireActual('../../common/overlay/useSheetMode'),
  useSheetMode: () => true,
  default: () => true,
}));
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }), useEvidenceJump: () => jest.fn() }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: mockStore } }) }));
jest.mock('../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../hooks/dashboardContextObject'),
  useDashboard: (...args: unknown[]) => jest.requireMock('../../../hooks/useDashboardContext').useDashboard(...args),
}));
jest.mock('../common/CandidateLabel', () => ({
  CandidateLabel: ({ candidateId }: { candidateId: string }) => `Application ${candidateId.replace(/^gh-app-/, '')}`,
  CandidateNamesScope: ({ children }: { children: unknown }) => children,
}));
jest.mock('../OpenReqActivityChart', () => ({ OpenReqActivityChart: () => null }));

const cutoff = new Date('2026-09-12T12:00:00');
const req = { req_id: 'role', req_number: 'REQ-1', req_title: 'Senior Software Engineer', status: RequisitionStatus.Open, hiring_manager_id: 'hm', raw_data: { openings: [{ id: 'one', status: 'open', opened_at: '2026-07-01', application_id: null }] } } as unknown as Requisition;
const applications = Array.from({ length: 3 }, (unused, index) => ({
  candidate_id: `gh-app-${100 + index}`, ats_candidate_id: `${500 + index}`, req_id: 'role',
  disposition: CandidateDisposition.Active, current_stage: 'SCREEN', source: 'Referral', applied_at: new Date('2026-09-01T12:00:00'),
} as unknown as Candidate));
const mockStore = { requisitions: [req], users: [{ user_id: 'hm', name: 'Hiring manager' }], candidates: applications, config: DEFAULT_CONFIG };
const row = buildOpenReqInventory([req], applications, [], DEFAULT_CONFIG, cutoff)[0];
const evidence = buildOpenReqPipelineEvidence([req], applications, [], DEFAULT_CONFIG, cutoff)(row);

const originalResizeObserver = global.ResizeObserver;
beforeAll(() => { global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver; });
afterAll(() => { global.ResizeObserver = originalResizeObserver; });

const renderSheet = () => render(<MemoryRouter><OpenReqDetail open selected={row} requisitions={[req]} events={[]} cutoff={cutoff} evidence={evidence} onClose={jest.fn()} onAfterClose={jest.fn()} onOpenFullPage={jest.fn()} /></MemoryRouter>);
const press = (shiftKey = false) => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Tab', shiftKey });
const sheet = () => screen.getByRole('dialog');
const activeTab = () => within(sheet()).getByRole('tab', { selected: true });
const panel = () => within(sheet()).getByRole('tabpanel');
/** Every stop a full turn of Tab (or Shift+Tab) visits, from `start`. */
const turn = (start: HTMLElement, shiftKey = false) => {
  start.focus();
  const seen: Element[] = [start];
  for (let step = 0; step < 200; step += 1) {
    press(shiftKey);
    if (document.activeElement === start) return seen;
    seen.push(document.activeElement as Element);
  }
  throw new Error('Tab never came back round');
};

it('pins the tabs above the body, so the tiles sit between the tabs and the panel in the page', () => {
  renderSheet();
  const tiles = within(sheet()).getByRole('button', { name: /^Active applications: / });
  expect(activeTab().compareDocumentPosition(tiles) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(tiles.compareDocumentPosition(panel()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('moves Tab from the tabs to the shown panel, and Shift+Tab from the panel back to its tab', () => {
  renderSheet();
  activeTab().focus();
  press();
  expect(document.activeElement).toBe(panel());
  press(true);
  expect(document.activeElement).toBe(activeTab());
  // The same on another section.
  fireEvent.keyDown(activeTab(), { key: 'ArrowRight' });
  expect(activeTab().textContent).toBe('Pipeline');
  press();
  expect(document.activeElement).toBe(panel());
  expect(panel().getAttribute('aria-labelledby')).toBe(activeTab().id);
  press(true);
  expect(document.activeElement).toBe(activeTab());
});

it('still reaches every stop in the sheet once a turn, the body\'s first ones after the panel\'s', () => {
  renderSheet();
  const stops = focusableElements(sheet());
  const forward = turn(activeTab());
  expect(forward[1]).toBe(panel());
  expect(new Set(forward).size).toBe(forward.length);
  expect([...forward].sort((a, b) => stops.indexOf(a as HTMLElement) - stops.indexOf(b as HTMLElement))).toEqual(stops);
  for (const name of [/^Openings to fill: /, /^Active applications: /, /^Open full page$/]) {
    const stop = within(sheet()).getByRole('button', { name });
    expect(forward).toContain(stop);
    // After the panel's own stops, not before them.
    expect(forward.indexOf(stop)).toBeGreaterThan(forward.indexOf(panel()));
  }
  // Shift+Tab walks the same turn backwards.
  const backward = turn(activeTab(), true);
  expect(backward).toEqual([forward[0], ...forward.slice(1).reverse()]);
});
