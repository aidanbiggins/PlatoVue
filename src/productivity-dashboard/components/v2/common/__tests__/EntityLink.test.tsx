/**
 * One link to the page of one thing: it carries ids only, names the page it
 * came from for Back, renders text for a placeholder, an id that holds a
 * person or a page where links are off, and inside a clickable table row it
 * navigates once without also opening the row.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { EntityLink, EntityLinksOff, entityPath } from '../EntityLink';
import { DataTableV2 } from '../../table/DataTableV2';
import { DashboardContext } from '../../../../hooks/dashboardContextObject';
import type { MemberAccess } from '../../../../services/memberAccessRules';

let location: { pathname: string; search: string; state: unknown } | null = null;
function Probe() {
  const here = useLocation();
  location = { pathname: here.pathname, search: here.search, state: here.state };
  return null;
}

function renderAt(node: React.ReactNode, at = '/diagnose/recruiter/rec-1?range=90') {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Routes><Route path="*" element={<>{node}<Probe /></>} /></Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => { location = null; });

describe('entityPath', () => {
  it('gives each kind its page, and none to a placeholder, a person-like candidate id or a blank', () => {
    expect(entityPath('role', 'gh-job-1')).toBe('/open-req-status/gh-job-1');
    expect(entityPath('recruiter', 'gh-recruiter-5')).toBe('/diagnose/recruiter/gh-recruiter-5');
    expect(entityPath('hm', 'gh-hm-8')).toBe('/diagnose/hiring-managers/gh-hm-8');
    expect(entityPath('interviewer', 'gh-hm-8')).toBe('/diagnose/interviewers?view=self&person=gh-hm-8');
    expect(entityPath('candidate', 'gh-app-3')).toBe('/candidates/gh-app-3');
    expect(entityPath('department', 'Sales')).toBe('/leader?dept=Sales');
    expect(entityPath('team', '7_Odile')).toBe('/leader?orgRoot=7_Odile');
    for (const [kind, id] of [['hm', 'gh-hm-unknown'], ['recruiter', 'rec-unassigned'], ['interviewer', null], ['candidate', 'ada@example.com'], ['candidate', 'Ada Lovelace'], ['department', '  ']] as const) {
      expect(entityPath(kind, id)).toBeNull();
    }
  });
});

describe('EntityLink', () => {
  it('opens the page with this page named for Back', () => {
    renderAt(<EntityLink kind="hm" id="gh-hm-8" from="Recruiter">Hank Manager</EntityLink>);
    fireEvent.click(screen.getByRole('button', { name: 'Hank Manager' }));
    expect(location).toEqual({ pathname: '/diagnose/hiring-managers/gh-hm-8', search: '', state: { from: '/diagnose/recruiter/rec-1?range=90', fromLabel: 'Recruiter' } });
  });

  it('renders text, not a link, for a placeholder or a candidate id that may not travel', () => {
    renderAt(<>
      <p><EntityLink kind="hm" id="gh-hm-unknown">Nobody</EntityLink></p>
      <p><EntityLink kind="candidate" id="ada@example.com">Someone</EntityLink></p>
    </>);
    expect(screen.getByText('Nobody').closest('button')).toBeNull();
    expect(screen.getByText('Someone').closest('button')).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('renders text inside EntityLinksOff (a shared link, an export, the landing)', () => {
    renderAt(<EntityLinksOff><EntityLink kind="role" id="gh-job-1">Build Engineer</EntityLink></EntityLinksOff>);
    expect(screen.getByText('Build Engineer').closest('button')).toBeNull();
  });

  it('renders text outside a router', () => {
    render(<EntityLink kind="role" id="gh-job-1">Build Engineer</EntityLink>);
    expect(screen.getByText('Build Engineer').closest('button')).toBeNull();
  });

  it('inside a clickable row: the link navigates once and the row does not open; elsewhere on the row, the row opens', () => {
    const onRowClick = jest.fn();
    type Row = { id: string; role: string };
    renderAt(
      <DataTableV2<Row>
        columns={[
          { key: 'role', header: 'Role', render: row => <EntityLink kind="role" id={row.id} from="Hiring manager">{row.role}</EntityLink> },
          { key: 'stage', header: 'Stage', render: () => 'Onsite' },
        ]}
        data={[{ id: 'gh-job-1', role: 'Build Engineer' }]}
        keyExtractor={row => row.id}
        onRowClick={onRowClick}
      />,
      '/diagnose/hiring-managers/gh-hm-8',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Build Engineer' }));
    expect(location?.pathname).toBe('/open-req-status/gh-job-1');
    expect(onRowClick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Onsite'));
    expect(onRowClick).toHaveBeenCalledTimes(1);
  });
});

describe('EntityLink to the page the reader is on', () => {
  const isText = (name: string) => expect(screen.getByText(name).closest('button')).toBeNull();

  it('is text on that role, hiring manager or interviewer page, and a link to any other', () => {
    renderAt(<>
      <p><EntityLink kind="role" id="gh-job-1" from="This role">Build Engineer</EntityLink></p>
      <p><EntityLink kind="role" id="gh-job-2" from="This role">Cloud Engineer</EntityLink></p>
    </>, '/open-req-status/gh-job-1');
    isText('Build Engineer');
    expect(screen.getByRole('button', { name: 'Cloud Engineer' })).toBeTruthy();
  });

  it('is text on the same hiring manager page and the same interviewer view', () => {
    const { unmount } = renderAt(<EntityLink kind="hm" id="gh-hm-8" from="Hank">Hank Manager</EntityLink>, '/diagnose/hiring-managers/gh-hm-8');
    isText('Hank Manager');
    unmount();
    renderAt(<>
      <p><EntityLink kind="interviewer" id="gh-p-1">Ivy Interviewer</EntityLink></p>
      <p><EntityLink kind="interviewer" id="gh-p-2">Ian Interviewer</EntityLink></p>
    </>, '/diagnose/interviewers?view=self&person=gh-p-1&range=90');
    isText('Ivy Interviewer');
    expect(screen.getByRole('button', { name: 'Ian Interviewer' })).toBeTruthy();
  });

  it('on Leader View: the department shown is text, another keeps the leader and grouping, and a link from elsewhere is the department alone', () => {
    const { unmount } = renderAt(<>
      <p><EntityLink kind="department" id="Sales" from="Leader View">Sales</EntityLink></p>
      <p><EntityLink kind="department" id="Data" from="Leader View">Data</EntityLink></p>
    </>, '/leader?orgRoot=7_Odile&orgDepth=direct&group=team&dept=Sales');
    isText('Sales');
    fireEvent.click(screen.getByRole('button', { name: 'Data' }));
    expect(location?.pathname).toBe('/leader');
    const params = new URLSearchParams(location?.search);
    expect(Object.fromEntries(params)).toEqual({ dept: 'Data', orgRoot: '7_Odile', orgDepth: 'direct', group: 'team' });
    unmount();
    renderAt(<EntityLink kind="department" id="Data" from="Hank">Data</EntityLink>, '/diagnose/hiring-managers/gh-hm-8');
    fireEvent.click(screen.getByRole('button', { name: 'Data' }));
    expect(`${location?.pathname}${location?.search}`).toBe('/leader?dept=Data');
  });

  it('on a leader\'s whole team, their team link is text; inside one of their departments it opens the whole team', () => {
    const { unmount } = renderAt(<EntityLink kind="team" id="7_Odile">Odile</EntityLink>, '/leader?orgRoot=7_Odile&orgDepth=all');
    isText('Odile');
    unmount();
    renderAt(<EntityLink kind="team" id="7_Odile">Odile</EntityLink>, '/leader?orgRoot=7_Odile&dept=Sales');
    fireEvent.click(screen.getByRole('button', { name: 'Odile' }));
    expect(`${location?.pathname}${location?.search}`).toBe('/leader?orgRoot=7_Odile');
  });
});

describe('EntityLink and member access', () => {
  const asMember = (access: MemberAccess, node: React.ReactNode) => renderAt(
    <DashboardContext.Provider value={{ state: { memberAccess: access } } as never}>{node}</DashboardContext.Provider>,
    '/diagnose/recruiter/rec-1',
  );

  it('is text where the member may not open the page, and a link where they may', () => {
    asMember({ pages: ['group:command-center', 'diagnose:recruiter', 'diagnose:hiring-managers'], lockedFilters: null, hideOfferPay: false }, <>
      <p><EntityLink kind="role" id="gh-job-1">Build Engineer</EntityLink></p>
      <p><EntityLink kind="department" id="Sales">Sales</EntityLink></p>
      <p><EntityLink kind="interviewer" id="gh-p-1">Ivy Interviewer</EntityLink></p>
      <p><EntityLink kind="hm" id="gh-hm-8">Hank Manager</EntityLink></p>
      <p><EntityLink kind="recruiter" id="rec-2">Rae Recruiter</EntityLink></p>
    </>);
    expect(screen.getByText('Build Engineer').closest('button')).toBeNull();
    expect(screen.getByText('Sales').closest('button')).toBeNull();
    expect(screen.getByText('Ivy Interviewer').closest('button')).toBeNull();
    expect(screen.getByRole('button', { name: 'Hank Manager' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rae Recruiter' })).toBeTruthy();
  });

  it('keeps departments and teams as text for a member with hiring managers fixed (Leader View is closed to them)', () => {
    asMember({ pages: null, lockedFilters: { hiringManagerIds: ['gh-hm-8'] }, hideOfferPay: false }, <>
      <p><EntityLink kind="department" id="Sales">Sales</EntityLink></p>
      <p><EntityLink kind="team" id="7_Odile">Odile</EntityLink></p>
      <p><EntityLink kind="role" id="gh-job-1">Build Engineer</EntityLink></p>
    </>);
    expect(screen.getByText('Sales').closest('button')).toBeNull();
    expect(screen.getByText('Odile').closest('button')).toBeNull();
    expect(screen.getByRole('button', { name: 'Build Engineer' })).toBeTruthy();
  });
});
