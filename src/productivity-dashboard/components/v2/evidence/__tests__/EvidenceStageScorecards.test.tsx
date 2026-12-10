// The stage drawer's `stageScorecards` shape: a role's applications in one
// stage, with how each interview round went in place of the stage and source
// columns every row would repeat. A dot per interviewer, the votes in words,
// and in place, each interviewer's own word.

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EvidenceDrawer } from '../EvidenceDrawer';
import { roundParts } from '../ScorecardRounds';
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
const round = (stage: string, panel: Seat[], day = 2): InterviewRoundFacts => ({ stage, heldAt: new Date(2026, 9, day, 13), panel, loops: [{ heldAt: new Date(2026, 9, day, 13), panel }] });

const row = (id: string, entered: Date, interviewRounds: InterviewRoundFacts[]): EvidenceRow => ({
  candidateId: `gh-app-${id}`, atsCandidateId: id, reqId: 'gh-job-1', reqNumber: 'JR900006', reqTitle: 'Director of Marketing',
  currentStage: 'ONSITE', reason: null, at: entered, source: 'Applied (Career Site)', recruiterName: null, hiringManagerName: null, interviewRounds,
});

const SPEC: EvidenceSectionSpec = {
  key: 'Applied (Career Site)', label: 'Applied (Career Site)', dateHeader: 'Entered', shape: 'stageScorecards',
  rows: [
    row('1', new Date(2026, 8, 8), [
      { ...round('Onsite', [vote('Ada Lovelace', 'no'), owed('Bo Diaz', 30), vote('Grace Hopper', 'strong_yes')]), loops: [{ heldAt: new Date(2026, 9, 2, 13), firstHeldAt: new Date(2026, 8, 15, 13), panel: [vote('Ada Lovelace', 'no'), owed('Bo Diaz', 30), vote('Grace Hopper', 'strong_yes')] }] },
      round('HM screen', [vote('Hal Manager', 'strong_yes')], 1),
      round('Recruiter screen', [vote('Rae Cruiter', 'yes')], 1),
    ]),
    row('2', new Date(2026, 8, 9), []),
    row('3', new Date(2026, 8, 7), [round('Onsite', [vote('Ada Lovelace', 'yes'), vote('Grace Hopper', 'yes'), vote('Cy Young', 'strong_yes')])]),
  ],
};

it('shows how each round went in place of the stage and source every row repeats', () => {
  render(<DataMaskingProvider><EvidenceDrawer open title="Onsite · 3 current" sections={[SPEC]} onClose={() => {}} /></DataMaskingProvider>);
  expect(screen.getByRole('columnheader', { name: /Scorecards/ })).not.toBeNull();
  expect(screen.queryByRole('columnheader', { name: /^Stage/ })).toBeNull();
  expect(screen.queryByRole('columnheader', { name: /^Source/ })).toBeNull();
  // Latest entered first: the one with nothing held yet says so.
  const rows = screen.getAllByRole('row').slice(1);
  expect(within(rows[0]).getByText('None held yet')).not.toBeNull();
  // Two rounds at most, the lead one spelled out, the earlier one as the calendar card's token.
  const cell = within(rows[1]).getByRole('button', { name: /^Scorecards:/ });
  expect(cell.textContent).toBe('Onsite · Strong yes · No · 1 owedHM screen · Strong yes1 earlier round');
  expect(within(cell).getAllByText('Strong yes', { selector: '.text-success' })).toHaveLength(2);
  expect(within(cell).getByText('No', { selector: '.text-destructive' })).not.toBeNull();
  expect(cell.getAttribute('aria-label')).toBe("Scorecards: Onsite, Strong yes, No, 1 owed; HM screen, Strong yes; Recruiter screen, Yes. Each interviewer's scorecard");
  // Three votes agree in kind: counted, not listed.
  expect(within(rows[2]).getByRole('button', { name: /^Scorecards:/ }).textContent).toBe('Onsite · 3 yes');
});

it('opens every round in place with each interviewer\'s own word, yes first', () => {
  render(<DataMaskingProvider><EvidenceDrawer open title="Onsite · 3 current" sections={[SPEC]} onClose={() => {}} /></DataMaskingProvider>);
  const cell = screen.getAllByRole('button', { name: /^Scorecards: Onsite, Strong yes/ })[0];
  expect(cell.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(cell);
  expect(cell.getAttribute('aria-expanded')).toBe('true');
  const detail = screen.getByTestId('scorecard-rounds-detail');
  const lines = within(detail).getAllByRole('listitem').filter(item => item.parentElement !== detail).map(item => item.textContent);
  expect(lines).toEqual(['Grace HopperStrong yes', 'Ada LovelaceNo', 'Bo DiazOwed 30h', 'Hal ManagerStrong yes', 'Rae CruiterYes']);
  // An interview held over more than one day says so, so an older owed card reads right.
  expect(detail.textContent).toContain('Onsite · Sep 15 – Oct 2');
  expect(detail.textContent).toContain('HM screen · Oct 1');
  fireEvent.click(cell);
  expect(screen.queryByTestId('scorecard-rounds-detail')).toBeNull();
});

it('keeps two interviews at one stage apart: a vote on the first never hides a card owed on the second', () => {
  const first = [vote('Ana Lee', 'yes')];
  const second = [owed('Ana Lee', 120)];
  const twice: InterviewRoundFacts = { stage: 'HM screen', heldAt: new Date(2026, 8, 20, 13), panel: [...second, ...first], loops: [{ heldAt: new Date(2026, 8, 20, 13), panel: second }, { heldAt: new Date(2026, 8, 5, 13), panel: first }] };
  const spec: EvidenceSectionSpec = { ...SPEC, rows: [row('9', new Date(2026, 8, 1), [twice])] };
  render(<DataMaskingProvider><EvidenceDrawer open title="HM screen · 1 current" sections={[spec]} onClose={() => {}} /></DataMaskingProvider>);
  const cell = screen.getByRole('button', { name: /^Scorecards:/ });
  expect(cell.textContent).toBe('HM screen · Yes · 1 owed');
  fireEvent.click(cell);
  expect(screen.getByTestId('scorecard-rounds-detail').textContent).toBe('HM screen · Sep 20Ana LeeOwed 5dHM screen · Sep 5Ana LeeYes');
});

it('sorts by the lead round, most yes first, with nothing held last both ways', () => {
  render(<DataMaskingProvider><EvidenceDrawer open title="Onsite · 3 current" sections={[SPEC]} onClose={() => {}} /></DataMaskingProvider>);
  const header = screen.getByRole('columnheader', { name: /Scorecards/ });
  fireEvent.click(header);
  let rows = screen.getAllByRole('row').slice(1).map(item => item.textContent ?? '');
  expect(rows[0]).toContain('3 yes');
  expect(rows[1]).toContain('1 owed');
  expect(rows[2]).toContain('None held yet');
  fireEvent.click(header);
  rows = screen.getAllByRole('row').slice(1).map(item => item.textContent ?? '');
  expect(rows[0]).toContain('1 owed');
  expect(rows[1]).toContain('3 yes');
  expect(rows[2]).toContain('None held yet');
});

it('words a round with no vote in by what is still out, and a held round with no panel recorded', () => {
  expect(roundParts({ panel: [owed('A', 3), { interviewer: 'B', state: 'closed', recommendation: null, owedHours: null }] }, true).map(part => part.text)).toEqual(['1 owed', '1 not filed']);
  expect(roundParts({ panel: [{ interviewer: 'A', state: 'no-vote', recommendation: null, owedHours: null }] }).map(part => part.text)).toEqual(['1 no recommendation']);
  expect(roundParts({ panel: [vote('A', 'yes'), vote('B', 'no'), vote('C', 'no')] }, true).map(part => part.text)).toEqual(['Mixed']);
  expect(roundParts({ panel: [] }).map(part => part.text)).toEqual(['no interviewer recorded']);
  // Two who said the same are counted, not repeated.
  expect(roundParts({ panel: [vote('A', 'yes'), vote('B', 'yes')] }).map(part => part.text)).toEqual(['2 yes']);
  expect(roundParts({ panel: [vote('A', 'no'), vote('B', 'yes')] }).map(part => part.text)).toEqual(['Yes', 'No']);
});
