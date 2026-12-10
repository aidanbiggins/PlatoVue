/**
 * FoldedViews on a phone with `phonePicker`: no switch above the page's
 * header; the view draws one picker under its own question from
 * `useFoldedView()`, and that picker still writes `?view=`.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { FoldedViews, useFoldedView } from '../FoldedViews';
import { ViewSwitch } from '../../common/controls';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));

const VIEWS = [{ value: 'managers', label: 'Hiring managers' }, { value: 'friction', label: 'HM friction' }];

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
}

/** A view that draws the fold's picker under its own question, as a page would. */
function Page({ view }: { view: string }) {
  const folded = useFoldedView();
  return (
    <section>
      <h1>Which hiring managers slow hiring?</h1>
      {folded && <ViewSwitch ariaLabel={folded.ariaLabel} label="View" options={folded.views} value={folded.view} onChange={folded.setView} phoneAs="segmented" />}
      <p data-testid="view">{view}</p>
    </section>
  );
}

function renderAt(entry: string, props: { phonePicker?: boolean; views?: typeof VIEWS } = {}) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route
          path="*"
          element={(
            <>
              <FoldedViews ariaLabel="Hiring managers view" views={props.views ?? VIEWS} phonePicker={props.phonePicker}>
                {view => <Page view={view} />}
              </FoldedViews>
              <Where />
            </>
          )}
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe('FoldedViews on a phone', () => {
  it('with phonePicker, draws no switch of its own: the one picker sits under the page question', () => {
    const { container } = renderAt('/diagnose/hiring-managers?start=2026-01-01', { phonePicker: true });
    const groups = screen.getAllByRole('group', { name: 'Hiring managers view' });
    expect(groups).toHaveLength(1);
    // Under the question, inside the view, not above it.
    expect(container.querySelector('section')!.contains(groups[0])).toBe(true);
    expect(screen.getByRole('heading').compareDocumentPosition(groups[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the handed-over picker switches the view and writes ?view= like the fold\'s own switch', () => {
    renderAt('/diagnose/hiring-managers?start=2026-01-01', { phonePicker: true });
    fireEvent.click(screen.getByRole('button', { name: 'HM friction' }));
    expect(screen.getByTestId('view').textContent).toBe('friction');
    const params = new URLSearchParams(screen.getByTestId('where').textContent!.split('?')[1]);
    expect(params.get('view')).toBe('friction');
    expect(params.get('start')).toBe('2026-01-01');
    fireEvent.click(screen.getByRole('button', { name: 'Hiring managers' }));
    expect(screen.getByTestId('where').textContent).toBe('/diagnose/hiring-managers?start=2026-01-01');
  });

  it('without phonePicker, keeps its own switch at the top and hands nothing to the view', () => {
    const { container } = renderAt('/diagnose/hiring-managers', {});
    const groups = screen.getAllByRole('group', { name: 'Hiring managers view' });
    expect(groups).toHaveLength(1);
    expect(container.querySelector('section')!.contains(groups[0])).toBe(false);
  });

  it('with one view left, there is no picker anywhere', () => {
    renderAt('/diagnose/hiring-managers', { phonePicker: true, views: [VIEWS[0]] });
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.getByTestId('view').textContent).toBe('managers');
  });
});
