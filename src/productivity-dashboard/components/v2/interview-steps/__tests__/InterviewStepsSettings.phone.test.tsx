/**
 * Interview steps on a phone: the steps come first. One sort for every group
 * sits in a View sheet: View at the right end of its row, and the line saying
 * the sort, full width, under that row. One line pointing at where funnel
 * stages are pinned sits right under that line, above the first group (how
 * steps count is in the page's help); the Email card goes under the groups. The Counts as picker shows the stage alone for a step left
 * at Greenhouse's stage. A saved answer flashes over the tab bar; a failed one
 * stays in view at the bottom.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InterviewStepsSettings } from '../InterviewStepsSettings';
import type { InterviewStepRow } from '../../../../services/interviewStepInventory';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true }));
jest.mock('../InterviewStepEmailSetting', () => ({ InterviewStepEmailSetting: () => <p>Email setting</p> }));
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ rawDataStore: null, state: { dataStore: { requisitions: [], users: [], candidates: [], events: [], config: {} } } }),
}));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));

const step = (over: Partial<InterviewStepRow>): InterviewStepRow => ({
  kit: 'x', label: 'X', cards: 0, bookings: 0, cardsWithoutStage: 0, lastSeen: null,
  greenhouseStage: 'SCREEN', decision: null, countsAt: 'SCREEN', needsAnswer: false, cardCandidates: new Map(), ...over,
});
const mockRows = [
  step({ kit: 'alpha', label: 'Alpha Screen', cards: 2, bookings: 5 }),
  step({ kit: 'beta', label: 'Beta Screen', cards: 9, bookings: 1 }),
  step({ kit: 'mystery', label: 'Mystery Step', cards: 3, cardsWithoutStage: 3, greenhouseStage: null, countsAt: null, needsAnswer: true }),
];
const mockSave = jest.fn();
jest.mock('../useInterviewSteps', () => ({
  useInterviewSteps: () => ({ rows: mockRows, needsAnswer: mockRows.filter(r => r.needsAnswer), save: (...a: unknown[]) => mockSave(...a), canEdit: true, decidedBy: 'me@example.com' }),
}));

const renderPage = () => render(<MemoryRouter><InterviewStepsSettings /></MemoryRouter>);
const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const titlesIn = (group: string) => {
  const card = screen.getByRole('heading', { name: group }).closest('section') as HTMLElement;
  return within(card).getAllByText(/Screen$/, { selector: 'div.font-medium' }).map(el => el.textContent);
};

describe('Interview steps on a phone', () => {
  test('the steps come first; the pins pointer sits above the groups, the Email card under them', () => {
    renderPage();
    const view = screen.getByRole('button', { name: /^View options:/ });
    const line = screen.getByText('Each group sorted by scorecards, most first');
    const needs = screen.getByRole('heading', { name: 'Needs your answer (1)' });
    const screens = screen.getByRole('heading', { name: 'Recruiter screen (2)' });
    const pointer = screen.getByText(/Funnel stages for interviews are pinned in/);
    const email = screen.getByText('Email setting');
    expect(follows(view, line) && follows(line, pointer) && follows(pointer, needs) && follows(needs, screens) && follows(screens, email)).toBe(true);
    // The line has the full width under the control row, never beside View.
    const row = view.parentElement as HTMLElement;
    expect(row.className).toContain('justify-end');
    expect(row.contains(line)).toBe(false);
    expect(row.nextElementSibling).toBe(line);
    // How steps count is the help's: no fold of paragraphs on the page.
    expect(screen.queryByRole('button', { name: 'How steps count' })).toBeNull();
    expect(screen.queryByText(/Your answer here wins over a pin/)).toBeNull();
    // No Sort row in any group: the one sort is in the View sheet.
    expect(screen.queryByText('Sort by')).toBeNull();
  });

  test('one sort in the View sheet orders every group, and the line says it', async () => {
    renderPage();
    expect(titlesIn('Recruiter screen (2)')).toEqual(['Beta Screen', 'Alpha Screen']);
    fireEvent.click(screen.getByRole('button', { name: 'View options: Each group sorted by scorecards, most first' }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort every group by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Booked, most first' }));
    await waitFor(() => expect(screen.getByText('Each group sorted by booked, most first')).toBeTruthy());
    expect(titlesIn('Recruiter screen (2)')).toEqual(['Alpha Screen', 'Beta Screen']);
    // Only the label's first word is lowercased: "A to Z" stays as written.
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort every group by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Step name, Z to A' }));
    await waitFor(() => expect(screen.getByText('Each group sorted by step name, Z to A')).toBeTruthy());
  });

  test('a step left at Greenhouse’s stage shows the stage alone in its picker', () => {
    renderPage();
    const picker = document.querySelector('[id$="-alpha"][role="combobox"]') as HTMLElement;
    expect(picker.textContent).toContain('Recruiter screen');
    expect(picker.textContent).not.toContain('Greenhouse:');
  });

  test('a saved answer flashes; a failed one stays in view at the bottom of the page', async () => {
    mockSave.mockResolvedValueOnce({ saved: true }).mockResolvedValueOnce({ saved: false, error: 'Your answer could not be saved.' });
    const { container } = renderPage();
    const choose = async (label: string) => {
      fireEvent.click(document.querySelector('[id$="-alpha"][role="combobox"]') as HTMLElement);
      fireEvent.click(await screen.findByRole('option', { name: label }));
    };
    await choose('HM screen');
    await waitFor(() => expect(screen.getByTestId('flash-status').textContent).toMatch(/^Saved\. Alpha Screen/));
    expect(screen.queryByRole('alert')).toBeNull();
    await choose('Onsite');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Your answer could not be saved.');
    expect(alert.className).toContain('sticky');
    // Last in the page's flow, so it floats over the tab bar from wherever the picker was.
    const page = container.firstElementChild as HTMLElement;
    expect(Array.from(page.children).indexOf(alert)).toBeGreaterThan(Array.from(page.children).indexOf(screen.getByText('Email setting')));
  });

  test('the No scorecard switch shows on a phone card and saves at once', async () => {
    mockSave.mockResolvedValue({ saved: true });
    renderPage();
    fireEvent.click(screen.getByRole('switch', { name: 'Alpha Screen: no scorecard' }));
    await waitFor(() => expect(mockSave).toHaveBeenCalledWith({ alpha: expect.objectContaining({ milestone: 'SCREEN', scorecard: false }) }));
  });
});
