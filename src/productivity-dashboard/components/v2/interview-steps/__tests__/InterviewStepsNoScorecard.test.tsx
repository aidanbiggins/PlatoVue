/**
 * Settings › Interview steps: a No scorecard switch under each step's choice.
 * It saves at once and says so; a marked row carries a No scorecard badge.
 * Hidden for an ignored step; off limits for a step that counts nowhere
 * until a milestone is picked. The in-app question offers the same mark as a
 * check box, saved with the answers.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InterviewStepsSettings } from '../InterviewStepsSettings';
import { InterviewStepsQuestion } from '../InterviewStepsQuestion';
import type { InterviewStepRow } from '../../../../services/interviewStepInventory';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../InterviewStepEmailSetting', () => ({ InterviewStepEmailSetting: () => null }));
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ rawDataStore: null, state: { dataStore: { requisitions: [], users: [], candidates: [], events: [], config: {} } } }),
}));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));

const step = (over: Partial<InterviewStepRow>): InterviewStepRow => ({
  kit: 'x', label: 'X', cards: 0, bookings: 0, cardsWithoutStage: 0, lastSeen: null,
  greenhouseStage: 'ONSITE', decision: null, countsAt: 'ONSITE', needsAnswer: false, cardCandidates: new Map(), ...over,
});
const mockRows = [
  step({ kit: 'candidate lunch', label: 'Candidate Lunch', bookings: 4 }),
  step({ kit: 'walk out', label: 'Walk Out', bookings: 3, decision: { milestone: 'ONSITE', label: 'Walk Out', decidedAt: '2026-11-01T00:00:00.000Z', scorecard: false } }),
  step({ kit: 'skip me', label: 'Skip Me', cards: 1, decision: { milestone: 'ignore', decidedAt: '2026-11-01T00:00:00.000Z' }, countsAt: 'ignore' }),
  step({ kit: 'mystery', label: 'Mystery Step', cards: 3, cardsWithoutStage: 3, greenhouseStage: null, countsAt: null, needsAnswer: true }),
];
const mockSave = jest.fn();
jest.mock('../useInterviewSteps', () => ({
  useInterviewSteps: () => ({ rows: mockRows, needsAnswer: mockRows.filter(r => r.needsAnswer), save: (...a: unknown[]) => mockSave(...a), canEdit: true, decidedBy: 'admin-1' }),
}));

beforeEach(() => { mockSave.mockResolvedValue({ saved: true }); });

describe('No scorecard in Settings', () => {
  test('turning it on saves the step where it counts now, marked, and says so', async () => {
    render(<MemoryRouter><InterviewStepsSettings /></MemoryRouter>);
    const lunch = screen.getByRole('switch', { name: 'Candidate Lunch: no scorecard' });
    expect(lunch.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(lunch);
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved. Candidate Lunch needs no scorecard.'));
    expect(mockSave).toHaveBeenCalledWith({ 'candidate lunch': expect.objectContaining({ milestone: 'ONSITE', label: 'Candidate Lunch', decidedBy: 'admin-1', scorecard: false }) });
  });

  test('a marked step shows the badge and turns off again', async () => {
    render(<MemoryRouter><InterviewStepsSettings /></MemoryRouter>);
    const walkOut = screen.getByRole('switch', { name: 'Walk Out: no scorecard' });
    expect(walkOut.getAttribute('aria-checked')).toBe('true');
    const row = walkOut.closest('tr') as HTMLElement;
    // The badge in the Step cell, beside the switch's own label.
    expect(within(row).getAllByText('No scorecard')).toHaveLength(2);
    fireEvent.click(walkOut);
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved. Walk Out needs a scorecard again.'));
    const saved = mockSave.mock.calls[0][0]['walk out'];
    expect(saved).toMatchObject({ milestone: 'ONSITE', label: 'Walk Out' });
    expect('scorecard' in saved).toBe(false);
  });

  test('hidden for an ignored step; waits for a milestone on a step that counts nowhere', () => {
    render(<MemoryRouter><InterviewStepsSettings /></MemoryRouter>);
    expect(screen.queryByRole('switch', { name: 'Skip Me: no scorecard' })).toBeNull();
    expect((screen.getByRole('switch', { name: 'Mystery Step: no scorecard' }) as HTMLButtonElement).disabled).toBe(true);
    // Only the marked step carries the badge.
    const lunchRow = screen.getByRole('switch', { name: 'Candidate Lunch: no scorecard' }).closest('tr') as HTMLElement;
    expect(within(lunchRow).getAllByText('No scorecard')).toHaveLength(1);
  });
});

describe('No scorecard in the question', () => {
  test('waits for a choice on a step with no stage, then saves the answer marked', async () => {
    const onClose = jest.fn();
    render(<InterviewStepsQuestion onClose={onClose} onOpenSettings={jest.fn()} />);
    const box = screen.getByRole('checkbox', { name: 'Mystery Step: no scorecard' });
    expect((box as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: 'Onsite' }));
    await waitFor(() => expect((screen.getByRole('checkbox', { name: 'Mystery Step: no scorecard' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mystery Step: no scorecard' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 answer' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mockSave).toHaveBeenCalledWith({ mystery: expect.objectContaining({ milestone: 'ONSITE', scorecard: false }) });
  });

  test('a tick then Ignore: the mark comes off and is not saved', async () => {
    render(<InterviewStepsQuestion onClose={jest.fn()} onOpenSettings={jest.fn()} />);
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: 'Onsite' }));
    await waitFor(() => expect((screen.getByRole('checkbox', { name: 'Mystery Step: no scorecard' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mystery Step: no scorecard' }));
    fireEvent.click(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: /Ignore it/ }));
    await waitFor(() => expect((screen.getByRole('checkbox', { name: 'Mystery Step: no scorecard' }) as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getByRole('checkbox', { name: 'Mystery Step: no scorecard' }).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 answer' }));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    const saved = mockSave.mock.calls[0][0].mystery;
    expect(saved.milestone).toBe('ignore');
    expect('scorecard' in saved).toBe(false);
  });
});

describe('A mark that was the step\'s only answer', () => {
  const extra = [
    step({ kit: 'meet greet', label: 'Meet Greet', bookings: 2, decision: { milestone: 'ONSITE', label: 'Meet Greet', decidedAt: '2026-11-01T00:00:00.000Z', scorecard: false, markedOnly: true } as InterviewStepRow['decision'] }),
    step({ kit: 'tour', label: 'Office Tour', cards: 2, greenhouseStage: 'FINAL', countsAt: 'FINAL', needsAnswer: true }),
  ];
  beforeAll(() => { mockRows.push(...extra); });
  afterAll(() => { mockRows.splice(mockRows.length - extra.length, extra.length); });

  test('Settings: turning it off clears the answer, back to Greenhouse\'s stage', async () => {
    render(<MemoryRouter><InterviewStepsSettings /></MemoryRouter>);
    fireEvent.click(screen.getByRole('switch', { name: 'Meet Greet: no scorecard' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe("Saved. Meet Greet needs a scorecard again and counts at Greenhouse's stage."));
    expect(mockSave).toHaveBeenCalledWith({ 'meet greet': null });
  });

  test('Settings: Greenhouse\'s stage on a marked step says the mark was cleared', async () => {
    render(<MemoryRouter><InterviewStepsSettings /></MemoryRouter>);
    const row = screen.getByRole('switch', { name: 'Walk Out: no scorecard' }).closest('tr') as HTMLElement;
    fireEvent.click(within(row).getByRole('combobox'));
    fireEvent.click(await screen.findByRole('option', { name: /Greenhouse: Onsite/ }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe("Saved. Walk Out counts at Greenhouse's stage again; its No scorecard mark is cleared."));
    expect(mockSave).toHaveBeenCalledWith({ 'walk out': null });
  });

  test('Question: ticked alone, the answer is saved as the mark\'s fallback; with a choice, a real answer', async () => {
    const onClose = jest.fn();
    render(<InterviewStepsQuestion onClose={onClose} onOpenSettings={jest.fn()} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Office Tour: no scorecard' }));
    fireEvent.click(screen.getByRole('combobox', { name: 'Mystery Step' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Onsite' }));
    await waitFor(() => expect((screen.getByRole('checkbox', { name: 'Mystery Step: no scorecard' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mystery Step: no scorecard' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 answers' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const saved = mockSave.mock.calls[0][0];
    expect(saved.tour).toMatchObject({ milestone: 'FINAL', scorecard: false, markedOnly: true });
    expect(saved.mystery).toMatchObject({ milestone: 'ONSITE', scorecard: false });
    expect('markedOnly' in saved.mystery).toBe(false);
  });
});
