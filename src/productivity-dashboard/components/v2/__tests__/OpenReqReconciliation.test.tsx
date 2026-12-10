import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { OpenReqReconciliation } from '../OpenReqReconciliation';
import type { OpenReqReconciliation as Report } from '../../../services/openReqReconciliation';
import { downloadCSV } from '../../../services/exportService';

jest.mock('../../../services/exportService', () => ({ downloadCSV: jest.fn() }));
jest.mock('../../common/overlay/GlassDrawer', () => ({ GlassDrawer: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

const report: Report = {
  ruleVersion: 'open-req-inventory-v2',
  context: { workspaceId: 'org', assessedAt: '2026-09-12T12:00:00Z', loadedAt: null, preparedAt: '2026-09-12T12:00:00Z', scope: 'All authorized roles', viewDefinition: 'view=all', structureRevision: null, freshness: 'snapshot' },
  roles: Array.from({ length: 26 }, (_, index) => ({ id: `role-${index}`, number: `REQ-${index}`, title: `Role ${index}`, status: 'Open', reportedCapacity: 1, remaining: null, applications: 0, ownershipVerified: false, managerIds: [], checks: [], openings: [] })),
  totals: { roles: 26, paused: 0, knownRemaining: 0, resolvedRoles: 0, unresolvedRoles: 26, applications: 0 },
};
const renderReport = (selected = report, dataChanged = false) => render(<OpenReqReconciliation report={selected} open dataChanged={dataChanged} onClose={jest.fn()} onAfterClose={jest.fn()} />);

describe('count reconciliation drawer', () => {
  beforeEach(() => jest.clearAllMocks());

  it('pages evidence but downloads all rows', () => {
    renderReport();
    expect(screen.getByRole('heading', { name: 'Role 0', exact: true })).not.toBeNull();
    expect(screen.queryByRole('heading', { name: 'Role 25', exact: true })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next evidence' }));
    expect(screen.getByRole('heading', { name: 'Role 25', exact: true })).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Requisition totals CSV' }));
    expect(downloadCSV).toHaveBeenCalledWith(expect.stringContaining('"role-0"'), expect.stringMatching(/^open-req-roles-/));
    expect(jest.mocked(downloadCSV).mock.calls[0][0]).toContain('"role-25"');
  });

  it('explains a newer data load without changing the held extract', () => {
    renderReport(report, true);
    expect(screen.getByRole('status').textContent).toContain('held steady');
    expect(screen.getByText(/Data loaded: Not available/)).not.toBeNull();
  });

  it('disables downloads for an empty selection', () => {
    renderReport({ ...report, roles: [], totals: { ...report.totals, roles: 0, unresolvedRoles: 0 } });
    expect((screen.getByRole('button', { name: 'Requisition totals CSV' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Opening evidence CSV' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows both totals in the family stat recipe', () => {
    const { container } = renderReport();
    const values = Array.from(container.querySelectorAll('.tabular-nums.text-2xl')).map(element => element.textContent);
    expect(values).toEqual(['0', '26']);
    expect(container.querySelector('.text-3xl')).toBeNull();
  });

  it('offers a retry when download preparation fails', () => {
    jest.mocked(downloadCSV).mockImplementationOnce(() => { throw new Error('Download unavailable'); });
    renderReport();
    fireEvent.click(screen.getByRole('button', { name: 'Opening evidence CSV' }));
    expect(screen.getByRole('alert').textContent).toContain('Try the download again');
    fireEvent.click(screen.getByRole('button', { name: 'Opening evidence CSV' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(downloadCSV).toHaveBeenCalledTimes(2);
  });
});
