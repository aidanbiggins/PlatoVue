import React from 'react';
import { render, screen } from '@testing-library/react';
import { BreachTableV2 } from '../BreachTableV2';
import type { ReqBreachSummary } from '../../../../types/slaTypes';

jest.mock('../../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (v: string) => v, isMasked: false }),
}));
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], candidates: [], users: [] } } }),
}));

function breach(id: string, count: number, hours: number): ReqBreachSummary {
  return {
    req_id: id,
    req_title: `Role ${id}`,
    recruiter_id: null,
    recruiter_name: null,
    hiring_manager_id: null,
    hiring_manager_name: null,
    breach_count: count,
    total_breach_hours: hours,
    worst_stage: 'SCREEN',
    worst_breach_hours: hours,
    days_open: 10,
    candidate_count: 3,
    breach_records: [],
    candidate_ids: [],
  };
}

// The total is summed over the listed reqs only, so the copy names them:
// "total breaches" read as every breach in the org.
describe('BreachTableV2 summary copy', () => {
  it('names the reqs the breach total is summed over', () => {
    render(<BreachTableV2 breaches={[breach('R1', 3, 30), breach('R2', 2, 10)]} />);
    const button = screen.getByRole('button', { name: /^Open the 5 breaches on these 2 reqs, / });
    expect(button.textContent).toContain('5 breaches on these 2 reqs');
    expect(button.textContent).not.toContain('total breaches');
  });
});
