import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { OverCapacityActionsV2 } from '../OverCapacityActionsV2';
import type { HoursCapacityVerdict } from '../../../../services/capacityRebalancerService';

const verdict: HoursCapacityVerdict = {
  kind: 'over_capacity',
  recruiterCount: 4,
  totalWorkloadHours: 192,
  totalCapacityHours: 160,
  teamUtilization: 1.2,
  spareHours: 0,
  overageHours: 32,
  weeklyCapacityHours: 40,
  impliedHeadcount: 5,
  overloaded: [],
  available: [],
};

describe('OverCapacityActionsV2', () => {
  it('lists hire, reduce demand and outsource, with the headcount the hours imply', () => {
    render(<OverCapacityActionsV2 verdict={verdict} />);
    expect(screen.getByText('Team over capacity: moving reqs cannot fix it')).toBeTruthy();
    expect(screen.getByText('Hire more recruiters')).toBeTruthy();
    expect(screen.getByText(/192 h\/wk of work needs about 5 recruiters at 40 h\/wk each; you have 4/)).toBeTruthy();
    expect(screen.getByText('Reduce demand')).toBeTruthy();
    expect(screen.getByText('Outsource or use agencies')).toBeTruthy();
  });

  it('leaves the hire line out when the hours do not exceed the team', () => {
    render(<OverCapacityActionsV2 verdict={{ ...verdict, impliedHeadcount: 4 }} />);
    expect(screen.queryByText('Hire more recruiters')).toBeNull();
    expect(screen.getByText('Reduce demand')).toBeTruthy();
  });

  it('leaves the hire line out when hours are not measurable', () => {
    render(<OverCapacityActionsV2 verdict={{ ...verdict, impliedHeadcount: null }} />);
    expect(screen.queryByText('Hire more recruiters')).toBeNull();
  });

  it('the hours figure opens the candidates behind the workload', () => {
    const onOpenEvidence = jest.fn();
    render(<OverCapacityActionsV2 verdict={verdict} onOpenEvidence={onOpenEvidence} />);
    fireEvent.click(screen.getByRole('button', { name: /open the candidates behind the hours/i }));
    expect(onOpenEvidence).toHaveBeenCalledWith('workload', 'Workload hours');
  });
});
