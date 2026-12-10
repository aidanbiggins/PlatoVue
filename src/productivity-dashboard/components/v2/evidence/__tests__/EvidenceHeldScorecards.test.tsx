// A week's Held interviews (the role page's Role history cell, the Funnel
// report, the Overview week): each held interview carries its panel's
// scorecards, so the drawer shows the votes at a glance in a Scorecards
// column, the calendar card's token over each interviewer's own word. Other
// interview lists (calendar, reschedules) keep their Interviewers column.

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EvidenceDrawer } from '../EvidenceDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import type { EvidenceRow, EvidenceSectionSpec, InterviewRoundFacts } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

beforeEach(() => {
  (useIsMobile as jest.Mock).mockReturnValue(false);
  localStorage.setItem('dataMaskingEnabled', 'false');
});

type Seat = InterviewRoundFacts['panel'][number];
const vote = (interviewer: string, recommendation: string): Seat => ({ interviewer, state: 'vote', recommendation, owedHours: null });
const owed = (interviewer: string, owedHours: number): Seat => ({ interviewer, state: 'owed', recommendation: null, owedHours });
const closed = (interviewer: string): Seat => ({ interviewer, state: 'closed', recommendation: null, owedHours: null });
const round = (panel: Seat[], day: number): InterviewRoundFacts => ({ stage: 'Onsite', heldAt: new Date(2026, 10, day, 13), panel, loops: [{ heldAt: new Date(2026, 10, day, 13), panel }] });

const row = (id: string, day: number, panel: Seat[] | null): EvidenceRow => ({
  candidateId: `gh-app-${id}`, atsCandidateId: id, reqId: 'gh-job-1', reqNumber: 'JR900006', reqTitle: 'Director of Marketing',
  currentStage: 'ONSITE', reason: null, at: new Date(2026, 10, day, 13), source: 'Referral', recruiterName: 'Rae Cruiter', hiringManagerName: 'Hal Manager',
  interview: { stage: 'Onsite', status: 'Completed', kits: ['Onsite loop'], interviewers: (panel ?? []).map(seat => seat.interviewer) },
  ...(panel ? { interviewRounds: [round(panel, day)] } : {}),
});

const held = (rows: EvidenceRow[]): EvidenceSectionSpec => ({ key: 'onsites', label: 'Onsites held', dateHeader: 'Held', shape: 'interview', rows });

const SPEC = held([
  row('1', 2, [vote('Ada Lovelace', 'strong_yes'), vote('Grace Hopper', 'strong_yes')]),
  row('2', 3, [vote('Ada Lovelace', 'yes'), vote('Bo Diaz', 'no')]),
  row('3', 4, [owed('Cy Young', 30), closed('Dee Ray')]),
  row('4', 5, [vote('Ada Lovelace', 'yes'), vote('Grace Hopper', 'strong_yes')]),
]);

const renderDrawer = (spec: EvidenceSectionSpec) => render(
  <DataMaskingProvider><EvidenceDrawer open title="Onsites held · week of Nov 2" sections={[spec]} onClose={() => {}} /></DataMaskingProvider>,
);
const bodyRows = () => screen.getAllByRole('row').slice(1);

it('shows each held interview\'s votes in place of the bare interviewer list', () => {
  renderDrawer(SPEC);
  expect(screen.getByRole('columnheader', { name: /Scorecards/ })).not.toBeNull();
  expect(screen.queryByRole('columnheader', { name: /^Interviewers/ })).toBeNull();
  const rows = bodyRows();
  // Agreement in word: the label once, then each person's word.
  const first = within(rows[0]).getByRole('group', { name: /^Scorecards:/ });
  expect(first.getAttribute('aria-label')).toBe('Scorecards: Strong yes. Ada Lovelace, Strong yes; Grace Hopper, Strong yes');
  expect(within(first).getAllByText('Strong yes', { selector: '.text-success' })).toHaveLength(3);
  // A split reads Mixed, muted, never green.
  const second = within(rows[1]).getByRole('group', { name: /^Scorecards:/ });
  const mixed = within(second).getByText('Mixed');
  expect(mixed.className).toContain('text-muted-foreground');
  expect(mixed.className).not.toContain('text-success');
  expect(within(second).getByText('No', { selector: '.text-destructive' })).not.toBeNull();
  // No vote in: no token, each card owed or not filed.
  const third = within(rows[2]).getByRole('group', { name: /^Scorecards:/ });
  expect(third.textContent).toBe('Cy YoungOwed 30hDee RayNot filed');
  expect(third.getAttribute('aria-label')).toBe('Scorecards: Cy Young, Owed 30h; Dee Ray, Not filed');
  // Agreement in kind, not in word: counted.
  expect(within(rows[3]).getByRole('group', { name: /^Scorecards:/ }).textContent).toBe('2 yesAda LovelaceYesGrace HopperStrong yes');
  expect(screen.queryByText(/passed/i)).toBeNull();
});

it('keeps the Interviewers column for interview lists with no scorecards', () => {
  renderDrawer(held([row('5', 2, null)]));
  expect(screen.queryByRole('columnheader', { name: /Scorecards/ })).toBeNull();
  expect(screen.getByRole('columnheader', { name: /Interviewers/ })).not.toBeNull();
});

it('sorts by the votes, most yes first, then fewest, both ways', () => {
  renderDrawer(SPEC);
  const header = screen.getByRole('columnheader', { name: /Scorecards/ });
  const tokens = () => bodyRows().map(item => within(item).getByRole('group', { name: /^Scorecards:/ }).getAttribute('aria-label')?.split('.')[0]);
  fireEvent.click(header);
  // All yes ahead of a split or none in (a split's yes and no cancel).
  expect(tokens().slice(0, 2).sort()).toEqual(['Scorecards: 2 yes', 'Scorecards: Strong yes']);
  fireEvent.click(header);
  expect(tokens().slice(2).sort()).toEqual(['Scorecards: 2 yes', 'Scorecards: Strong yes']);
});

it('masks interviewer names in privacy mode in the held cell', () => {
  localStorage.setItem('dataMaskingEnabled', 'true');
  renderDrawer(SPEC);
  expect(screen.queryByText(/Ada Lovelace|Grace Hopper|Bo Diaz|Cy Young|Dee Ray/)).toBeNull();
  expect(screen.getAllByRole('group', { name: /^Scorecards:/ }).some(cell => /Ada Lovelace/.test(cell.getAttribute('aria-label') ?? ''))).toBe(false);
});

it('masks the names in a stage drawer\'s opened rounds too', () => {
  localStorage.setItem('dataMaskingEnabled', 'true');
  const spec: EvidenceSectionSpec = { key: 'src', label: 'Referral', dateHeader: 'Entered', shape: 'stageScorecards', rows: [row('6', 2, [vote('Ada Lovelace', 'yes'), owed('Bo Diaz', 5)])] };
  renderDrawer(spec);
  fireEvent.click(screen.getByRole('button', { name: /^Scorecards:/ }));
  const detail = screen.getByTestId('scorecard-rounds-detail');
  expect(detail.textContent).not.toMatch(/Ada Lovelace|Bo Diaz/);
  expect(detail.textContent).toContain('Yes');
});

it('puts the scorecards on the phone card, full width', () => {
  (useIsMobile as jest.Mock).mockReturnValue(true);
  renderDrawer(held([row('1', 2, [vote('Ada Lovelace', 'strong_yes'), owed('Bo Diaz', 3)])]));
  const cell = screen.getByRole('group', { name: /^Scorecards:/ });
  expect(cell.textContent).toBe('Strong yesAda LovelaceStrong yesBo DiazOwed 3h');
});
