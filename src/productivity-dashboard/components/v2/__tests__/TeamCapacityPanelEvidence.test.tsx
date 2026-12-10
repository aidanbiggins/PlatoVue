// Team capacity's numbers open the candidates the capacity model priced the
// workload from: each recruiter line and the headline. Without a workload
// model there are no rows, and the headline says so instead of opening nothing.

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { TeamCapacityPanelV2 } from '../TeamCapacityPanelV2';

const RECRUITERS = [
  { recruiterId: 'r1', recruiterName: 'Priya Raman', team: 'TA', openReqs: 4, demandWU: 30, capacityWU: 40, utilization: 0.75 },
  { recruiterId: 'r2', recruiterName: 'Sam Ortiz', team: 'TA', openReqs: 2, demandWU: 10, capacityWU: 40, utilization: 0.25 },
];
const TEAMS = [{ team: 'TA', totalCapacity: 80, usedCapacity: 40, utilization: 0.5, headcount: 2, openReqs: 6 }];
const NO_MODEL_TEAMS = [{ team: 'TA', totalCapacity: 0, usedCapacity: 0, utilization: 0, headcount: 2, openReqs: 6 }];

const renderPanel = (ui: React.ReactElement) => render(<DataMaskingProvider>{ui}</DataMaskingProvider>);

afterEach(() => localStorage.clear());

describe('TeamCapacityPanelV2 — numbers open their rows', () => {
  it('a recruiter line opens that recruiter, the headline and hours open the team', () => {
    const onOpenRecruiter = jest.fn();
    const onOpenAll = jest.fn();
    renderPanel(<TeamCapacityPanelV2 teams={TEAMS} recruiters={RECRUITERS} onOpenRecruiter={onOpenRecruiter} onOpenAll={onOpenAll} />);

    fireEvent.click(screen.getByRole('button', { name: /^Sam Ortiz: 25% utilized/ }));
    expect(onOpenRecruiter).toHaveBeenCalledWith('r2');

    fireEvent.click(screen.getByRole('button', { name: /^Team 50% utilized/ }));
    fireEvent.click(screen.getByRole('button', { name: /^40 of 80 hours a week/ }));
    expect(onOpenAll).toHaveBeenCalledTimes(2);
  });

  it('without a workload model nothing is a button and the headline says why', () => {
    const { container } = renderPanel(
      <TeamCapacityPanelV2 teams={NO_MODEL_TEAMS} recruiters={RECRUITERS} onOpenRecruiter={jest.fn()} onOpenAll={jest.fn()} />,
    );
    expect(screen.queryByRole('button', { name: /utilized/ })).toBeNull();
    expect(container.querySelector('[data-no-evidence]')?.textContent).toBe('0%');
  });

  it('with no openers the lines stay plain text', () => {
    renderPanel(<TeamCapacityPanelV2 teams={TEAMS} recruiters={RECRUITERS} />);
    expect(screen.queryByRole('button', { name: /utilized/ })).toBeNull();
    expect(screen.getByText('Priya Raman')).toBeTruthy();
  });
});
