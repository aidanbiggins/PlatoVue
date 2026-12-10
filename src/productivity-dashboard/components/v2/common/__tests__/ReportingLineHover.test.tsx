import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReportingLineLayer, REPORTING_LINE_DELAY_MS } from '../ReportingLineHover';
import { EntityLink } from '../EntityLink';
import type { OrgStructureNode, OrgStructurePayload } from '../../../../types/orgStructure';

const node = (id: string, parentId: string | null, name: string, title: string | null = null): OrgStructureNode =>
  ({ id, parentId, name, title, location: null, employeeId: null, email: null, kind: 'person' });

let mockPayload: OrgStructurePayload | null = null;
const mockUsers = [
  { user_id: 'hm-1', name: 'Private Manager', email: null, role: 'HiringManager' },
  { user_id: 'hm-2', name: 'Lost Manager', email: null, role: 'HiringManager' },
  { user_id: 'int-1', name: 'Private Interviewer', email: null, role: 'Interviewer' },
  { user_id: 'int-2', name: 'Agency Person', email: null, role: 'Interviewer' },
];

let mockVersion: { payload: OrgStructurePayload } | null = null;
jest.mock('../../../../hooks/useOrgStructure', () => ({ useOrgStructure: () => ({ version: mockVersion }) }));
const mockDashboard = { state: { dataStore: { users: mockUsers, requisitions: [] } } };
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => mockDashboard }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useDataMasking: () => ({ mask: (value: string) => `Masked ${value.split(' ')[1] ?? value}` }) }));

const pointer = (element: Element, type: string, pointerType = 'mouse') => {
  const event = new MouseEvent(type, { bubbles: true });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  act(() => { element.dispatchEvent(event); });
};

function renderApp() {
  mockVersion = mockPayload ? { payload: mockPayload } : null;
  const view = render(
    <MemoryRouter>
      <ReportingLineLayer>
        <EntityLink kind="hm" id="hm-1">Private Manager</EntityLink>
        <EntityLink kind="hm" id="hm-2">Lost Manager</EntityLink>
        <EntityLink kind="interviewer" id="int-1">Private Interviewer</EntityLink>
        <EntityLink kind="interviewer" id="int-2">Agency Person</EntityLink>
        <EntityLink kind="role" id="req-1">A role</EntityLink>
      </ReportingLineLayer>
    </MemoryRouter>,
  );
  // The chart loads once the app is idle.
  act(() => { jest.advanceTimersByTime(3000); });
  return view;
}

beforeEach(() => {
  jest.useFakeTimers();
  mockPayload = {
    schemaVersion: 2, asOf: '2026-10-12', sourceName: 'chart.xlsx',
    nodes: [node('ceo', null, 'Top Boss', 'CEO'), node('hm', 'ceo', 'Private Manager', 'Director'), node('int', 'hm', 'Private Interviewer', 'Engineer')],
    matches: { hm: 'hm-1' },
  };
});
afterEach(() => { jest.useRealTimers(); });

describe('the reporting line on any name', () => {
  it('shows who an interviewer reports to after a short hover, masked, matched by the review rules', () => {
    renderApp();
    const name = screen.getByText('Private Interviewer');
    expect(name.getAttribute('data-person-line')).toBe('int-1');
    pointer(name, 'pointerover');
    act(() => { jest.advanceTimersByTime(REPORTING_LINE_DELAY_MS - 1); });
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => { jest.advanceTimersByTime(1); });
    const card = screen.getByRole('tooltip');
    expect(card.textContent).toContain('Masked Interviewer, Engineer, reports to Masked Manager, Director, who reports to Masked Boss, CEO.');
    expect(card.textContent).not.toMatch(/Private|Top/);
    expect(name.getAttribute('aria-describedby')).toBe('reporting-line-card');
  });

  it('hides when the pointer leaves, and on Escape', () => {
    renderApp();
    const name = screen.getByText('Private Manager');
    pointer(name, 'pointerover');
    act(() => { jest.advanceTimersByTime(REPORTING_LINE_DELAY_MS); });
    expect(screen.getByRole('tooltip').textContent).toContain('reports to Masked Boss, CEO.');
    pointer(name, 'pointerout');
    expect(screen.queryByRole('tooltip')).toBeNull();
    pointer(name, 'pointerover');
    act(() => { jest.advanceTimersByTime(REPORTING_LINE_DELAY_MS); });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('never opens on a touch: the tap opens the page', () => {
    renderApp();
    pointer(screen.getByText('Private Manager'), 'pointerover', 'touch');
    act(() => { jest.advanceTimersByTime(REPORTING_LINE_DELAY_MS * 2); });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('says "Not matched" for a reviewed hiring manager, and nothing for anyone else the chart lacks', () => {
    renderApp();
    pointer(screen.getByText('Lost Manager'), 'pointerover');
    act(() => { jest.advanceTimersByTime(REPORTING_LINE_DELAY_MS); });
    expect(screen.getByRole('tooltip').textContent).toContain('Not matched in the org chart');
    pointer(screen.getByText('Lost Manager'), 'pointerout');
    pointer(screen.getByText('Agency Person'), 'pointerover');
    act(() => { jest.advanceTimersByTime(REPORTING_LINE_DELAY_MS); });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('marks people only: a role link carries no mark', () => {
    renderApp();
    expect(screen.getByText('A role').closest('[data-person-line]')).toBeNull();
  });

  it('shows nothing without a published chart', () => {
    mockPayload = null;
    renderApp();
    pointer(screen.getByText('Private Manager'), 'pointerover');
    act(() => { jest.advanceTimersByTime(REPORTING_LINE_DELAY_MS); });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('marks nothing outside the app shell (a shared link, the landing)', () => {
    render(<MemoryRouter><EntityLink kind="hm" id="hm-1">Private Manager</EntityLink></MemoryRouter>);
    expect(screen.getByText('Private Manager').closest('[data-person-line]')).toBeNull();
  });
});
