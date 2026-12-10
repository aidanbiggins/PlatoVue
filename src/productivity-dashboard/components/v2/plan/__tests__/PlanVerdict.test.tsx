import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { PlanVerdict, planHref } from '../PlanVerdict';

function Where() {
  const location = useLocation();
  return <div data-testid="where">{location.pathname + location.search}</div>;
}

describe('PlanVerdict', () => {
  it('leads with the status word and the answer', () => {
    render(<PlanVerdict status="at-risk" headline="7 of 23 open reqs are at risk" trust="Based on 41 closed reqs" />);
    expect(screen.getByRole('region', { name: 'Answer' })).toBeTruthy();
    expect(screen.getByText('At risk')).toBeTruthy();
    expect(screen.getByText('7 of 23 open reqs are at risk')).toBeTruthy();
    expect(screen.getByText('Based on 41 closed reqs')).toBeTruthy();
  });

  it('lets a page use its own status word', () => {
    render(<PlanVerdict status="off-track" statusLabel="Over capacity" headline="Short 52 h/wk" />);
    expect(screen.getByText('Over capacity')).toBeTruthy();
    expect(screen.queryByText('Off track')).toBeNull();
  });

  it('opens the sibling tool with the context it carries', () => {
    render(
      <MemoryRouter initialEntries={['/plan/hiring-blueprint']}>
        <Routes>
          <Route path="*" element={<>
            <PlanVerdict
              status="on-track"
              headline="About 42 days to hire"
              next={[{ label: 'Model a team in Scenarios', to: planHref('/plan/scenarios', { scenario: 'spin_up_team', function: 'Engineering', level: '' }) }]}
            />
            <Where />
          </>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Model a team in Scenarios/ }));
    expect(screen.getByTestId('where').textContent).toBe('/plan/scenarios?scenario=spin_up_team&function=Engineering');
  });

  it('renders no Next row outside a router', () => {
    render(<PlanVerdict status="unknown" headline="Not enough history" next={[{ label: 'Go', to: '/plan/capacity' }]} />);
    expect(screen.queryByRole('navigation', { name: 'Next steps' })).toBeNull();
    expect(screen.getByText('Not enough data')).toBeTruthy();
  });
});

describe('planHref', () => {
  it('drops empty params', () => {
    expect(planHref('/plan/on-track', { req: null })).toBe('/plan/on-track');
    expect(planHref('/plan/on-track', { req: 'R-12' })).toBe('/plan/on-track?req=R-12');
  });
});
