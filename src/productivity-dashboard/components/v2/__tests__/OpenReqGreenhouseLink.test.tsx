/**
 * Open Req Status opens its requisitions in Greenhouse.
 *
 * The portfolio's secondary line (req number · function) and the role drawer's
 * description both carry the link to the job dashboard on the org's own host.
 * A requisition that did not come from Greenhouse prints its number alone.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { OpenReqPortfolio } from '../OpenReqPortfolio';
import { OpenReqDetail } from '../OpenReqDetail';
import { configureAtsLinks } from '../../../services/atsLinks';
import type { OpenReqRow } from '../../../services/openReqStatusService';

jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], users: [], candidates: [] } } }),
}));
// useDashboard lives beside the context object; these screens import it from there.
jest.mock('../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../hooks/dashboardContextObject'),
  useDashboard: (...args: unknown[]) => jest.requireMock('../../../hooks/useDashboardContext').useDashboard(...args),
}));
jest.mock('../evidence', () => ({
  useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }),
}));
jest.mock('../OpenReqActivityChart', () => ({ OpenReqActivityChart: () => null }));
// The drawer's own shell is covered elsewhere; here the description is the subject.
jest.mock('../../common/overlay/GlassDrawer', () => ({
  GlassDrawer: ({ description, children }: { description?: React.ReactNode; children: React.ReactNode }) => (
    <div><div data-testid="drawer-description">{description}</div>{children}</div>
  ),
}));

const makeRow = (reqId: string, reqNumber: string | null) => ({
  req: { req_id: reqId, req_number: reqNumber, req_title: 'Help Desk Analyst I', function: 'Support', recruiter_id: 'rec-1', opened_at: new Date('2026-09-01'), status: 'Open' },
  managerIds: ['hm-1'], remaining: 2, applications: [], stages: [], signals: [],
  condition: 'Unable to assess', lastActivity: null,
} as unknown as OpenReqRow);

const users = new Map([['rec-1', 'Rita Recruiter'], ['hm-1', 'Hal Manager']]);
const cutoff = new Date('2026-09-12');

beforeEach(() => configureAtsLinks({ greenhouseAppHost: 'app2.greenhouse.io' }));
afterEach(() => configureAtsLinks({ greenhouseAppHost: null }));

describe('OpenReqPortfolio', () => {
  it('links the req number under the role title', () => {
    render(<OpenReqPortfolio rows={[makeRow('gh-job-4000001', 'JR900005')]} cutoff={cutoff} users={users} mask={name => name} onSelect={jest.fn()} />);

    const link = screen.getByRole('link', { name: 'Open JR900005 in Greenhouse' }) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://app2.greenhouse.io/sdash/4000001');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    // The line still reads "JR900005 · Support".
    expect(screen.getByText('JR900005')).not.toBeNull();
    expect(screen.getByText(/· Support/)).not.toBeNull();
  });

  it('prints the number alone for a requisition that did not come from Greenhouse', () => {
    render(<OpenReqPortfolio rows={[makeRow('REQ-1', 'REQ-1')]} cutoff={cutoff} users={users} mask={name => name} onSelect={jest.fn()} />);

    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('REQ-1')).not.toBeNull();
  });

  it('says No req number, with the id in its tooltip, when the req has no number', () => {
    render(<OpenReqPortfolio rows={[makeRow('REQ-1', null)]} cutoff={cutoff} users={users} mask={name => name} onSelect={jest.fn()} />);

    const label = screen.getByText('No req number');
    expect(label.getAttribute('title')).toBe('REQ-1');
    expect(screen.queryByText('REQ-1')).toBeNull();
  });
});

describe('OpenReqDetail', () => {
  const renderDetail = (reqId: string, reqNumber: string | null) => {
    const row = makeRow(reqId, reqNumber);
    return render(
      <OpenReqDetail open selected={row} requisitions={[row.req]} events={[]} cutoff={cutoff} onClose={jest.fn()} onAfterClose={jest.fn()} />
    );
  };

  it('puts the Greenhouse link beside the req number in the drawer description', () => {
    renderDetail('gh-job-4000001', 'JR900005');

    const description = screen.getByTestId('drawer-description');
    expect(description.textContent).toContain('JR900005');
    const link = screen.getByRole('link', { name: 'Open JR900005 in Greenhouse' }) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://app2.greenhouse.io/sdash/4000001');
    expect(description.contains(link)).toBe(true);
  });

  it('leaves the description as plain text for a non-Greenhouse requisition', () => {
    renderDetail('REQ-1', 'REQ-1');

    expect(screen.getByTestId('drawer-description').textContent).toBe('REQ-1');
    expect(screen.queryByRole('link', { name: /in Greenhouse$/ })).toBeNull();
  });
});
