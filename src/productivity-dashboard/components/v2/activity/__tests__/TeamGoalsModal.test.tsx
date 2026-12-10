/**
 * The goals editor and its button: admins only (members see who sets the
 * goals), a grid of people × measures that starts from each person's goal in
 * force and sums the team's as it is typed, keeps the goals of people not in
 * the view, a save carries the revision the editor saw, a newer revision locks Save, "Clear goals from
 * this week" asks first, the revisions table sorts, demo goals say they stay
 * in this browser, and every control is a 44px target.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TeamGoalsModal, type GoalPerson } from '../TeamGoalsModal';
import { TeamGoalsEditButton } from '../TeamGoalsEditButton';
import { useTeamGoals } from '../../../../hooks/useTeamGoals';
import type { UseTeamGoalsResult } from '../../../../hooks/useTeamGoals';
import { getOrgMemberEmails } from '../../../../services/organizationService';
import { dayKey, periodPresets, snapToMonday, sumTargets, weeksInSpan } from '../../../../services/teamGoals';
import type { TeamGoalRevision } from '../../../../services/teamGoals';
import { TEAM_GOALS_MESSAGES } from '../../../../services/teamGoalsStore';
import { GOAL_MEASURES } from '../../../../types/teamGoalTypes';
import type { GoalMeasure } from '../../../../types/teamGoalTypes';

let mockRole: string | null = 'admin';
jest.mock('../../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ currentOrg: { id: 'org-1' }, userRole: mockRole, user: { id: 'admin-1' } }),
}));
jest.mock('../../../../hooks/useTeamGoals', () => ({ useTeamGoals: jest.fn() }));
jest.mock('../../../../services/organizationService', () => ({ getOrgMemberEmails: jest.fn() }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

type Targets = Partial<Record<GoalMeasure, number>>;
const targetsOf = (raw: Targets, weighted: Targets = {}) =>
  Object.fromEntries(GOAL_MEASURES.map(m => [m, { raw: raw[m] ?? null, weighted: m === 'outreach' ? null : weighted[m] ?? null }])) as TeamGoalRevision['targets'];

function revision(
  n: number, from: string, to: string | null, byPerson: Record<string, [Targets, Targets?]>,
  updatedBy = 'admin-1', label: string | null = null,
): TeamGoalRevision {
  const people = new Map(Object.entries(byPerson).map(([id, [raw, weighted]]) => [id, targetsOf(raw, weighted)]));
  return {
    revision: n, effectiveFrom: from, effectiveTo: to, label, updatedBy, updatedAt: `2026-09-${10 + n}T16:00:00Z`,
    targets: sumTargets(people.values()), people, peopleCounted: people.size,
  };
}

// Ana and Ben are on the board; Cy has a goal and is not in the view.
const PEOPLE: GoalPerson[] = [
  { userId: 'ana', name: 'Ana Recruiter', role: 'Recruiter' },
  { userId: 'ben', name: 'Ben Sourcer', role: 'Sourcer' },
];
const REV1 = revision(1, '2020-01-06', null, {
  ana: [{ outreach: 300, screens: 50, hires: 2 }, { screens: 60 }],
  ben: [{ outreach: 200, screens: 30 }],
  cy: [{ hires: 1 }],
}, 'other-admin', 'Old');
const REV2 = revision(2, '2020-01-06', null, { ana: [{ screens: 55 }] }, 'admin-1', 'Newer');

let mockGoals: UseTeamGoalsResult;
const mockSave = jest.fn();
const mockClearFrom = jest.fn();
const mockReload = jest.fn();

function goals(revisions: TeamGoalRevision[], over: Partial<UseTeamGoalsResult> = {}): UseTeamGoalsResult {
  return {
    status: 'ready', message: null, revisions, latest: revisions[0] ?? null, local: false,
    save: mockSave, clearFrom: mockClearFrom, reload: mockReload, ...over,
  };
}

const today = new Date();
const presets = periodPresets(today);
const thisMonday = dayKey(snapToMonday(today));
const appliesFrom = thisMonday > presets.thisQuarter.from ? thisMonday : presets.thisQuarter.from;
const weeks = weeksInSpan(appliesFrom, presets.thisQuarter.to) as number;

beforeEach(() => {
  mockRole = 'admin';
  (useTeamGoals as jest.Mock).mockImplementation(() => mockGoals);
  (getOrgMemberEmails as jest.Mock).mockResolvedValue(new Map([['other-admin', 'dana@example.test']]));
  mockReload.mockResolvedValue(undefined);
  mockSave.mockResolvedValue(2);
  mockClearFrom.mockResolvedValue(2);
  mockGoals = goals([REV1]);
});

async function openModal(onClose = jest.fn()) {
  const view = render(<TeamGoalsModal open people={PEOPLE} nameOf={id => `Person ${id}`} onClose={onClose} />);
  await waitFor(() => expect(screen.queryByText('Loading the latest goals…')).toBeNull());
  return { ...view, onClose };
}

const cell = (who: string, measure: string, unit = 'a week') => screen.getByLabelText(`${who}: ${measure} ${unit}`) as HTMLInputElement;
const save = () => screen.getByRole('button', { name: 'Save for everyone' }) as HTMLButtonElement;

describe('TeamGoalsEditButton', () => {
  const button = () => render(<TeamGoalsEditButton people={PEOPLE} nameOf={id => id} />);

  it('shows admins the button, which opens the editor', async () => {
    button();
    fireEvent.click(screen.getByRole('button', { name: 'Edit goals' }));
    expect(await screen.findByRole('dialog', { name: 'Goals' })).toBeTruthy();
  });

  it('shows members who sets the goals, and no button', () => {
    mockRole = 'member';
    button();
    expect(screen.queryByRole('button', { name: 'Edit goals' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Who sets goals' })).toBeTruthy();
  });

  it('lets anyone edit demo goals, which stay in this browser', () => {
    mockRole = 'member';
    mockGoals = goals([], { local: true });
    button();
    expect(screen.getByRole('button', { name: 'Edit goals' })).toBeTruthy();
  });

  it('renders nothing when goals cannot be read at all', () => {
    mockGoals = goals([], { status: 'unavailable', message: TEAM_GOALS_MESSAGES.noWorkspace });
    const { container } = render(<TeamGoalsEditButton people={PEOPLE} nameOf={id => id} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('TeamGoalsModal', () => {
  it('reads the goals again on opening and starts each person from their goal in force', async () => {
    await openModal();
    expect(mockReload).toHaveBeenCalledTimes(1);
    expect(cell('Ana Recruiter', 'screens').value).toBe('50');
    expect(cell('Ben Sourcer', 'outreach').value).toBe('200');
    expect(cell('Ben Sourcer', 'offers').value).toBe('');
    // Someone with a goal who is not in the view is listed, so a save keeps their goal.
    expect(cell('Person cy', 'hires').value).toBe('1');
    expect(screen.getByText('Not in this view')).toBeTruthy();
    expect((screen.getByLabelText('Label') as HTMLInputElement).value).toBe(presets.thisQuarter.label);
    expect(screen.getByText('Revision 1', { exact: false })).toBeTruthy();
  });

  it('sums the team goal as it is typed', async () => {
    await openModal();
    expect(screen.getByTestId('team-goal-total-screens').textContent).toBe('80');
    expect(screen.getByTestId('team-goal-total-offers').textContent).toBe('–');
    fireEvent.change(cell('Ben Sourcer', 'screens'), { target: { value: '45' } });
    expect(screen.getByTestId('team-goal-total-screens').textContent).toBe('95');
  });

  it('saves each person\'s goals per week from the chosen Monday, blank as no goal, with the revision it saw', async () => {
    const { onClose } = await openModal();
    fireEvent.change(cell('Ana Recruiter', 'hires'), { target: { value: '' } });
    fireEvent.change(cell('Ben Sourcer', 'offers'), { target: { value: '2' } });
    await act(async () => { fireEvent.click(save()); });
    const input = mockSave.mock.calls[0][0];
    expect(input).toMatchObject({ expectedRevision: 1, effectiveFrom: appliesFrom, effectiveTo: presets.thisQuarter.to, label: presets.thisQuarter.label });
    expect(input.goals.ana.screens).toEqual({ weekly_target: 50, weekly_weighted_target: 60 });
    expect(input.goals.ana.hires).toEqual({ weekly_target: null, weekly_weighted_target: null });
    expect(input.goals.ben.offers).toEqual({ weekly_target: 2, weekly_weighted_target: null });
    expect(input.goals.ben.outreach).toEqual({ weekly_target: 200, weekly_weighted_target: null });
    expect(input.goals.cy.hires).toEqual({ weekly_target: 1, weekly_weighted_target: null });
    expect(onClose).toHaveBeenCalled();
  });

  it('sets one measure for everyone shown, and the search narrows who that is', async () => {
    await openModal();
    fireEvent.change(screen.getByLabelText('Find a person'), { target: { value: 'ben' } });
    fireEvent.change(screen.getByLabelText('Each, a week'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply to 1 person' }));
    fireEvent.change(screen.getByLabelText('Find a person'), { target: { value: '' } });
    expect(cell('Ben Sourcer', 'screens').value).toBe('4');
    expect(cell('Ana Recruiter', 'screens').value).toBe('50');
  });

  it('edits weighted goals on their own tab, with no weighted outreach', async () => {
    await openModal();
    fireEvent.click(screen.getByRole('button', { name: 'Weighted goals (optional)' }));
    expect(cell('Ana Recruiter', 'weighted screens').value).toBe('60');
    expect(screen.queryByLabelText('Ana Recruiter: weighted outreach a week')).toBeNull();
  });

  it('takes totals for the weeks and saves them per week', async () => {
    await openModal();
    fireEvent.click(screen.getByRole('button', { name: 'For the weeks' }));
    expect(cell('Ana Recruiter', 'screens', 'for the weeks').value).toBe(String(50 * weeks));
    fireEvent.change(cell('Ben Sourcer', 'offers', 'for the weeks'), { target: { value: String(3 * weeks) } });
    await act(async () => { fireEvent.click(save()); });
    expect(mockSave.mock.calls[0][0].goals.ben.offers).toEqual({ weekly_target: 3, weekly_weighted_target: null });
    expect(mockSave.mock.calls[0][0].goals.ana.screens.weekly_target).toBe(50);
  });

  it('refuses a number it cannot save', async () => {
    await openModal();
    fireEvent.change(cell('Ana Recruiter', 'hires'), { target: { value: 'lots' } });
    // Said under the grid and again in the footer beside Save, where the eye is.
    expect(screen.getAllByText('1 entry is not a number. Fix it or leave blank for no goal.')).toHaveLength(2);
    expect(screen.getByTestId('team-goals-footer-status').textContent).toBe('1 entry is not a number. Fix it or leave blank for no goal.');
    expect(screen.getByTestId('team-goals-footer-status').getAttribute('aria-live')).toBe('polite');
    // The bad field points at the sentence under the grid.
    const describedBy = cell('Ana Recruiter', 'hires').getAttribute('aria-describedby');
    expect(describedBy && document.getElementById(describedBy)?.textContent).toBe('1 entry is not a number. Fix it or leave blank for no goal.');
    expect(cell('Ana Recruiter', 'screens').getAttribute('aria-describedby')).toBeNull();
    expect(save().disabled).toBe(true);
  });

  it('keeps Save grey until something changes, and says so', async () => {
    await openModal();
    expect(save().disabled).toBe(true);
    expect(screen.getByTestId('team-goals-footer-status').textContent).toBe('Nothing changed yet');
    fireEvent.change(cell('Ana Recruiter', 'hires'), { target: { value: '3' } });
    expect(save().disabled).toBe(false);
    expect(screen.getByTestId('team-goals-footer-status').textContent).toBe('');
    // Back to what it opened with: nothing to save again.
    fireEvent.change(cell('Ana Recruiter', 'hires'), { target: { value: '2' } });
    expect(save().disabled).toBe(true);
  });

  it('shows a dash in an empty goal box: blank means no goal', async () => {
    await openModal();
    expect(cell('Ben Sourcer', 'hires').value).toBe('');
    expect(cell('Ben Sourcer', 'hires').getAttribute('placeholder')).toBe('–');
  });

  it('locks Save when another revision lands while it is open', async () => {
    const view = await openModal();
    mockGoals = goals([REV2, REV1]);
    view.rerender(<TeamGoalsModal open people={PEOPLE} nameOf={id => id} onClose={view.onClose} />);
    expect(screen.getAllByRole('alert').map(a => a.textContent).join(' ')).toContain(TEAM_GOALS_MESSAGES.stale);
    expect(save().disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Clear goals from this week' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('never calls its own save someone else\'s change while the save lands', async () => {
    // A live store: the save publishes the new revision before it resolves, as saveGoals does.
    const listeners = new Set<() => void>();
    (useTeamGoals as jest.Mock).mockImplementation(() => React.useSyncExternalStore(
      (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      () => mockGoals,
    ));
    let finish: (revision: number) => void = () => undefined;
    const publish = () => { mockGoals = goals([REV2, REV1]); listeners.forEach(listener => listener()); };
    mockSave.mockImplementation(() => { publish(); return new Promise<number>(resolve => { finish = resolve; }); });
    const { onClose } = await openModal();
    fireEvent.change(cell('Ana Recruiter', 'hires'), { target: { value: '3' } });
    await act(async () => { fireEvent.click(save()); });
    expect(screen.queryByText(TEAM_GOALS_MESSAGES.stale)).toBeNull();
    await act(async () => { finish(2); });
    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByText(TEAM_GOALS_MESSAGES.stale)).toBeNull();
  });

  it('never calls its own clearing someone else\'s change, and locks Save again when it fails', async () => {
    const listeners = new Set<() => void>();
    (useTeamGoals as jest.Mock).mockImplementation(() => React.useSyncExternalStore(
      (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      () => mockGoals,
    ));
    let fail: (error: Error) => void = () => undefined;
    mockClearFrom.mockImplementation(() => {
      mockGoals = goals([REV2, REV1]);
      listeners.forEach(listener => listener());
      return new Promise<number>((_resolve, reject) => { fail = reject; });
    });
    const { onClose } = await openModal();
    fireEvent.click(screen.getByRole('button', { name: 'Clear goals from this week' }));
    const dialog = await screen.findByRole('dialog', { name: 'Clear everyone\'s goals from this week?' });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Clear goals' })); });
    expect(screen.queryByText(TEAM_GOALS_MESSAGES.stale)).toBeNull();
    // The server refused it (someone else saved revision 2): now it is someone else's change.
    await act(async () => { fail(new Error(TEAM_GOALS_MESSAGES.stale)); });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getAllByRole('alert').map(a => a.textContent).join(' ')).toContain(TEAM_GOALS_MESSAGES.stale);
    expect(save().disabled).toBe(true);
  });

  it('shows why a save was refused', async () => {
    mockSave.mockRejectedValue(new Error(TEAM_GOALS_MESSAGES.notAdmin));
    const { onClose } = await openModal();
    fireEvent.change(cell('Ana Recruiter', 'hires'), { target: { value: '3' } });
    await act(async () => { fireEvent.click(save()); });
    expect(screen.getByRole('alert').textContent).toContain(TEAM_GOALS_MESSAGES.notAdmin);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('asks before clearing goals from this week, then saves the clearing revision', async () => {
    const { onClose } = await openModal();
    fireEvent.click(screen.getByRole('button', { name: 'Clear goals from this week' }));
    const dialog = await screen.findByRole('dialog', { name: 'Clear everyone\'s goals from this week?' });
    expect(mockClearFrom).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Clear goals' })); });
    expect(mockClearFrom).toHaveBeenCalledWith(thisMonday, 1);
    expect(onClose).toHaveBeenCalled();
  });

  const revisionsTable = () => { const tables = screen.getAllByRole('table'); return tables[tables.length - 1]; };

  it('lists earlier revisions in a sortable table, naming who saved each and how many people it holds', async () => {
    mockGoals = goals([REV2, REV1]);
    await openModal();
    fireEvent.click(screen.getByRole('button', { name: /Earlier goals \(2 revisions\)/ }));
    const table = revisionsTable();
    const column = (i: number) => within(table).getAllByRole('row').slice(1).map(row => within(row).getAllByRole('cell')[i].textContent);
    expect(column(0)).toEqual(['2', '1']);
    expect(column(3)).toEqual(['1', '3']);
    await waitFor(() => expect(within(table).getByText('dana@example.test')).toBeTruthy());
    expect(within(table).getByText('You')).toBeTruthy();
    fireEvent.click(within(table).getByRole('columnheader', { name: /Revision/ }));
    expect(column(0)).toEqual(['1', '2']);
  });

  it('sorts "Saved by" on the name it shows, not the user id behind it', async () => {
    // Ids sort admin-1 (You), mm-admin (aaron@), other-admin (dana@); names sort aaron@, dana@, You.
    const REV3 = revision(3, '2020-01-06', null, { ana: [{ screens: 90 }] }, 'mm-admin', 'Newest');
    (getOrgMemberEmails as jest.Mock).mockResolvedValue(new Map([['other-admin', 'dana@example.test'], ['mm-admin', 'aaron@example.test']]));
    mockGoals = goals([REV3, REV2, REV1]);
    await openModal();
    fireEvent.click(screen.getByRole('button', { name: /Earlier goals \(3 revisions\)/ }));
    const table = revisionsTable();
    await waitFor(() => expect(within(table).getByText('aaron@example.test')).toBeTruthy());
    const firstCells = () => within(table).getAllByRole('row').slice(1).map(row => within(row).getAllByRole('cell')[0].textContent);
    fireEvent.click(within(table).getByRole('columnheader', { name: /Saved by/ }));
    const ascending = firstCells();
    fireEvent.click(within(table).getByRole('columnheader', { name: /Saved by/ }));
    const descending = firstCells();
    expect([ascending, descending]).toEqual(expect.arrayContaining([['3', '1', '2'], ['2', '1', '3']]));
    expect(ascending).not.toEqual(descending);
  });

  it('says demo goals stay in this browser', async () => {
    mockGoals = goals([], { local: true });
    await openModal();
    expect(screen.getByText('Demo goals, saved in this browser only.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save in this browser' })).toBeTruthy();
    expect(getOrgMemberEmails).not.toHaveBeenCalled();
  });

  it('shows a load error with Retry instead of a form to save', async () => {
    mockGoals = goals([], { status: 'error', message: TEAM_GOALS_MESSAGES.needsMigration });
    render(<TeamGoalsModal open people={PEOPLE} nameOf={id => id} onClose={jest.fn()} />);
    expect(await screen.findByText(TEAM_GOALS_MESSAGES.needsMigration)).toBeTruthy();
    expect(save().disabled).toBe(true);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });
    expect(mockReload).toHaveBeenCalledTimes(2);
  });

  it('makes every field and action a 44px target', async () => {
    await openModal();
    const dialog = screen.getByRole('dialog', { name: 'Goals' });
    for (const input of within(dialog).getAllByRole('textbox')) expect(input.className).toContain('min-h-[44px]');
    for (const name of ['Save for everyone', 'Cancel', 'Clear goals from this week', 'Per week', 'For the weeks', 'Apply to 3 people']) {
      expect(within(dialog).getByRole('button', { name }).className).toMatch(/min-h-\[44px\]/);
    }
  });
});

describe('TeamGoalsModal unsaved edits', () => {
  it('closes at once when nothing was changed', async () => {
    const { onClose } = await openModal();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Discard goal changes?' })).toBeNull();
  });

  it('asks before throwing typed goals away, from Cancel, Escape or the close button', async () => {
    const { onClose } = await openModal();
    fireEvent.change(cell('Ben Sourcer', 'offers'), { target: { value: '2' } });
    for (const leave of [
      () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })),
      () => fireEvent.keyDown(document, { key: 'Escape' }),
      () => fireEvent.click(within(screen.getByRole('dialog', { name: 'Goals' })).getAllByRole('button', { name: 'Close' })[0]),
    ]) {
      leave();
      const ask = await screen.findByRole('dialog', { name: 'Discard goal changes?' });
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.click(within(ask).getByRole('button', { name: 'Keep editing' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Discard goal changes?' })).toBeNull());
      expect(cell('Ben Sourcer', 'offers').value).toBe('2');
    }
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Discard goal changes?' })).getByRole('button', { name: 'Discard' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not ask once an edit is typed back to what was saved', async () => {
    const { onClose } = await openModal();
    fireEvent.change(cell('Ana Recruiter', 'screens'), { target: { value: '51' } });
    fireEvent.change(cell('Ana Recruiter', 'screens'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('offers no clearing when no goals were ever saved', async () => {
    mockGoals = goals([]);
    await openModal();
    expect((screen.getByRole('button', { name: 'Clear goals from this week' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('TeamGoalsModal on a phone', () => {
  const originalMatchMedia = window.matchMedia;
  beforeAll(() => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width: 767.98px'), media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });
  afterAll(() => { window.matchMedia = originalMatchMedia; });

  it('takes the whole screen with a card per person, the team goal pinned and Clear at the end', async () => {
    await openModal();
    const dialog = screen.getByRole('dialog', { name: 'Goals' });
    expect(dialog.getAttribute('data-sheet')).toBe('full');
    const people = within(dialog).getByRole('list', { name: 'Goals by person' });
    expect(within(people).getAllByRole('listitem')).toHaveLength(3);
    const field = cell('Ben Sourcer', 'screens');
    expect(field.getAttribute('inputmode')).toBe('decimal');
    expect(field.className).toContain('min-h-[44px]');
    // The team goal and the search sit in one pinned bar above the cards.
    const total = screen.getByTestId('team-goal-total-screens');
    expect(total.textContent).toBe('80');
    expect(total.closest('.sticky')).toBe(screen.getByLabelText('Find a person').closest('.sticky'));
    fireEvent.change(field, { target: { value: '45' } });
    expect(total.textContent).toBe('95');
    // One footer row: Cancel and Save. Clear sits at the end of the form.
    const footer = dialog.querySelector('.glass-drawer-footer') as HTMLElement;
    expect(within(footer).getAllByRole('button').map(b => b.textContent)).toEqual(['Cancel', 'Save for everyone']);
    const body = within(dialog).getByRole('group', { name: 'Goals content' });
    expect(within(body).getByRole('button', { name: 'Clear goals from this week' })).toBeTruthy();
  });
  /** A stand-in visualViewport whose height can shrink the way a keyboard does. */
  function fakeViewport() {
    const listeners = new Set<() => void>();
    const viewport = {
      height: window.innerHeight, offsetTop: 0, width: window.innerWidth,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    };
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport });
    return {
      keyboard(px: number) {
        viewport.height = window.innerHeight - px;
        act(() => { listeners.forEach(fn => fn()); });
      },
      restore() { Object.defineProperty(window, 'visualViewport', { configurable: true, value: undefined }); },
    };
  }

  it('with the keyboard up pins only the team goal, on one line, and the search keeps focus', async () => {
    const viewport = fakeViewport();
    try {
      await openModal();
      const search = screen.getByLabelText('Find a person') as HTMLInputElement;
      search.focus();
      expect(screen.queryByTestId('team-goal-pinned')).toBeNull();
      viewport.keyboard(360);
      const pinned = screen.getByTestId('team-goal-pinned');
      expect(pinned.className).toContain('sticky');
      expect(within(pinned).getByTestId('team-goal-total-screens').textContent).toBe('80');
      expect(within(pinned).queryByLabelText('Find a person')).toBeNull();
      // The search box is the same element, no longer pinned, still focused.
      expect(screen.getByLabelText('Find a person')).toBe(search);
      expect(search.closest('.sticky')).toBeNull();
      expect(document.activeElement).toBe(search);
      // The full-screen editor hides its footer while the keyboard is up.
      expect(screen.getByRole('dialog', { name: 'Goals' }).querySelector('.glass-drawer-footer')).toBeNull();
      viewport.keyboard(0);
      expect(screen.queryByTestId('team-goal-pinned')).toBeNull();
      expect(search.closest('.sticky')).not.toBeNull();
    } finally {
      viewport.restore();
    }
  });

  it('on a phone held sideways pins only the team goal', async () => {
    const phoneMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width: 767.98px') || query.includes('max-height: 500px'), media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      await openModal();
      expect(within(screen.getByTestId('team-goal-pinned')).getByTestId('team-goal-total-screens')).toBeTruthy();
      expect(screen.getByLabelText('Find a person').closest('.sticky')).toBeNull();
    } finally {
      window.matchMedia = phoneMedia;
    }
  });

  it('moves to the next goal on Return, and closes the keyboard from the last', async () => {
    await openModal();
    const fields = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-goal-input]'));
    expect(fields.length).toBeGreaterThan(2);
    expect(fields[0].getAttribute('enterkeyhint')).toBe('next');
    const last = fields[fields.length - 1];
    expect(last.getAttribute('enterkeyhint')).toBe('done');
    fields[0].focus();
    fireEvent.keyDown(fields[0], { key: 'Enter' });
    expect(document.activeElement).toBe(fields[1]);
    last.focus();
    fireEvent.keyDown(last, { key: 'Enter' });
    expect(document.activeElement).not.toBe(last);
  });
});
