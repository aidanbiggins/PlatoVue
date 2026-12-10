import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { FoldedViews, useFoldedView } from '../FoldedViews';

const VIEWS = [{ value: 'managers', label: 'Hiring managers' }, { value: 'friction', label: 'HM friction' }] as const;

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
}

function renderAt(entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route
          path="*"
          element={(
            <>
              <FoldedViews ariaLabel="Hiring managers view" views={[...VIEWS]}>
                {view => <p data-testid="view">{view}</p>}
              </FoldedViews>
              <Where />
            </>
          )}
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe('FoldedViews (HM friction inside Hiring managers, the Rebalancer inside Capacity)', () => {
  it('opens on the page itself, with a 44px switch that names both views', () => {
    renderAt('/diagnose/hiring-managers');
    expect(screen.getByTestId('view').textContent).toBe('managers');
    const friction = screen.getByRole('button', { name: 'HM friction' });
    expect(friction.className).toContain('min-h-[44px]');
    expect(screen.getByRole('button', { name: 'Hiring managers' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('opens on the view a link names (?view=friction), keeping the link\'s other parameters', () => {
    renderAt('/diagnose/hiring-managers?start=2026-01-01&recruiters=r1&view=friction');
    expect(screen.getByTestId('view').textContent).toBe('friction');
    expect(screen.getByRole('button', { name: 'HM friction' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('writes the view to the address when switched, leaving dates and filters alone, and drops it for the page itself', () => {
    renderAt('/diagnose/hiring-managers?start=2026-01-01&recruiters=r1');
    fireEvent.click(screen.getByRole('button', { name: 'HM friction' }));
    expect(screen.getByTestId('view').textContent).toBe('friction');
    const params = new URLSearchParams(screen.getByTestId('where').textContent!.split('?')[1]);
    expect(params.get('view')).toBe('friction');
    expect(params.get('start')).toBe('2026-01-01');
    expect(params.get('recruiters')).toBe('r1');
    fireEvent.click(screen.getByRole('button', { name: 'Hiring managers' }));
    expect(screen.getByTestId('view').textContent).toBe('managers');
    expect(screen.getByTestId('where').textContent).toBe('/diagnose/hiring-managers?start=2026-01-01&recruiters=r1');
  });

  it('falls back to the page itself for a view it does not know', () => {
    renderAt('/diagnose/hiring-managers?view=nonsense');
    expect(screen.getByTestId('view').textContent).toBe('managers');
  });

  it('keeps its own switch from md up with phonePicker, and hands nothing to the view', () => {
    function Child({ view }: { view: string }) {
      return <p data-testid="view">{view}{useFoldedView() ? ' + picker' : ''}</p>;
    }
    const { container } = render(
      <MemoryRouter initialEntries={['/diagnose/hiring-managers']}>
        <FoldedViews ariaLabel="Hiring managers view" views={[...VIEWS]} phonePicker>
          {view => <Child view={view} />}
        </FoldedViews>
      </MemoryRouter>,
    );
    expect(screen.getByRole('group', { name: 'Hiring managers view' })).toBeTruthy();
    expect(screen.getByTestId('view').textContent).toBe('managers');
    const plain = render(
      <MemoryRouter initialEntries={['/diagnose/hiring-managers']}>
        <FoldedViews ariaLabel="Hiring managers view" views={[...VIEWS]}>
          {view => <Child view={view} />}
        </FoldedViews>
      </MemoryRouter>,
    );
    expect(container.innerHTML).toBe(plain.container.innerHTML);
  });
});
