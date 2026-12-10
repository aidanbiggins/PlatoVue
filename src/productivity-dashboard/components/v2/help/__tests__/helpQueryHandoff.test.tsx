/**
 * The page finder's "Search help for …" hands its words to Help in memory:
 * Help opens with them in the box, whether it was already open or not, and
 * reads them once. The address never carries them; Help's own /help?q= links
 * still fill the box.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { HelpCenterV2 } from '../HelpCenterV2';
import { handHelpQuery, takeHelpQuery } from '../helpQueryHandoff';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ aiConfig: null, isAiEnabled: false }) }));

function Where() {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}
function FinderGo({ words }: { words: string }) {
  const navigate = useNavigate();
  return <button type="button" onClick={() => { handHelpQuery(words); navigate('/help', { replace: true }); }}>Hand words</button>;
}
const box = () => screen.getByRole('searchbox', { name: 'Search help' }) as HTMLInputElement;

beforeEach(() => { takeHelpQuery(); });

describe('words handed to Help', () => {
  it('fill the box once, and never the address', () => {
    handHelpQuery('scorecard owed');
    const { unmount } = render(<MemoryRouter initialEntries={['/help']}><HelpCenterV2 /><Where /></MemoryRouter>);
    expect(box().value).toBe('scorecard owed');
    expect(screen.getByTestId('where').textContent).toBe('/help');
    unmount();
    render(<MemoryRouter initialEntries={['/help']}><HelpCenterV2 /></MemoryRouter>);
    expect(box().value).toBe('');
  });

  it('reach a Help page that is already open', () => {
    render(<MemoryRouter initialEntries={['/help']}><HelpCenterV2 /><FinderGo words="held interview" /><Where /></MemoryRouter>);
    expect(box().value).toBe('');
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Hand words' })); });
    expect(box().value).toBe('held interview');
    expect(screen.getByTestId('where').textContent).toBe('/help');
  });

  it('a /help?q= link still fills the box', () => {
    render(<MemoryRouter initialEntries={['/help?q=held%20interview']}><HelpCenterV2 /></MemoryRouter>);
    expect(box().value).toBe('held interview');
  });
});
