/**
 * The shared "what to do" panels: Needs a move lists the brief's own lists
 * once each, in their order (offer not sent, stuck after a yes, waiting,
 * scorecards owed), its count opens exactly those rows, a row opens its
 * candidate and names link to their pages; Close to offer lists the brief's
 * close-to-offer then the untimed ones. Below 768px both are stacked rows.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { buildPhoneBrief } from '../../../../services/phoneBriefService';
import type { OpenReqRow } from '../../../../services/openReqStatusService';
import type { ApplicationJourney, ReqPipelineEvidence, StageEvidence } from '../../../../services/openReqPipelineEvidence';
import { PIPELINE_STAGES, type PipelineStage } from '../../../../services/openReqStageVisibility';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { CandidateDisposition, CanonicalStage, RequisitionStatus } from '../../../../types/entities';
import type { Candidate, Requisition, User } from '../../../../types/entities';
import type { ScorecardChaseRow } from '../../../../types/recruiterProductivityTypes';
import type { EvidenceRequest } from '../../../../types/evidence';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { groupScorecardsByApplication, needsAMoveReason, needsAMoveRows, waitWords } from '../needsAMove';
import { SCORECARD_CARDS_LABEL } from '../entityEvidence';
import { stageWord } from '../../stageWords';
import { NeedsAMovePanel } from '../NeedsAMovePanel';
import { CloseToOfferPanel } from '../CloseToOfferPanel';

jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));
jest.mock('../../evidence', () => ({ useEvidence: jest.fn() }));
// Labels from ids: names are the names service's business, not these panels'.
jest.mock('../../common/CandidateLabel', () => ({
  CandidateNamesScope: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  CandidateLabel: ({ candidateId }: { candidateId: string }) => <span>{`Application ${candidateId}`}</span>,
  useCandidateLabel: (candidateId: string) => ({ label: `Application ${candidateId}`, hasName: false, pending: false }),
}));

const { useDashboard } = jest.requireMock('../../../../hooks/useDashboardContext') as { useDashboard: jest.Mock };
const { useIsMobile } = jest.requireMock('../../../../hooks/useIsMobile') as { useIsMobile: jest.Mock };
const { useEvidence } = jest.requireMock('../../evidence') as { useEvidence: jest.Mock };

const role = { req_id: 'r1', req_title: 'Build Engineer', status: RequisitionStatus.Open, recruiter_id: 'gh-recruiter-1', hiring_manager_id: 'gh-hm-2' } as Requisition;
const row: OpenReqRow = { req: role, openings: [], remaining: 2, capacityKnown: true, applications: [], stages: [], lastMovement: null, lastActivity: null, movementBusinessDays: null, signals: [], condition: 'Needs attention', managerIds: ['gh-hm-2'], ownershipVerified: true };
const candidate = (id: string, stage: PipelineStage, extra: Partial<Candidate> = {}): Candidate => ({ candidate_id: id, req_id: 'r1', disposition: CandidateDisposition.Active, current_stage: stage, applied_at: new Date('2026-09-01'), ...extra } as Candidate);
const journey = (id: string, stage: PipelineStage, overrides: Partial<ApplicationJourney> = {}, extra: Partial<Candidate> = {}): ApplicationJourney => ({
  candidate: candidate(id, stage, extra), current: stage, active: true, reached: new Map(), ageDays: 3, stageEnteredAt: new Date('2026-10-28T12:00:00'), observedAgeDays: 3, offerAgeDays: null, nextInterview: null,
  acceptedAt: null, plannedStart: null, outcomes: new Map(), feedback: 'positive', votes: { yes: 3, no: 0 }, stageBaseline: { medianDays: 4, sampleSize: 40, cohort: 'company' }, offerChance: null, ...overrides,
});
function evidence(current: ApplicationJourney[], stale: ApplicationJourney[]): ReqPipelineEvidence {
  const stages: StageEvidence[] = [...PIPELINE_STAGES, { key: 'Other' as const, label: 'Unmapped' }].map(stage => {
    const here = current.filter(item => item.current === stage.key);
    return { key: stage.key, label: stage.label, current: here, ever: here, recent: [], stale: stale.filter(item => item.current === stage.key), assessed: here.length, scheduled: 0, resolved: [], passed: 0, expected: null };
  });
  return { stages, accepted: [], upcomingStarts: [], staleRatio: 1.5 };
}
const panelists = ['One', 'Two', 'Three', 'Four', 'Five'].map((word, i) => ({ user_id: `gh-int-${i + 1}`, name: `Panelist ${word}` }));
const users = [{ user_id: 'gh-recruiter-1', name: 'Riley Recruiter' }, { user_id: 'gh-hm-2', name: 'Harper Manager' }, { user_id: 'gh-hm-9', name: 'Ivan Interviewer' }, ...panelists] as User[];
const close = journey('close', CanonicalStage.ONSITE, { offerChance: { rate: 0.62, total: 80, passed: 49, cohort: 'company', feedback: true, key: 'k' }, nextInterview: { at: new Date('2026-11-04T15:00:00'), stage: CanonicalStage.FINAL } });
const untimed = journey('untimed', CanonicalStage.FINAL, { ageDays: null, stageEnteredAt: null });
const atOffer = journey('at-offer', CanonicalStage.OFFER, { ageDays: 2 });
const stuck = journey('stuck', CanonicalStage.ONSITE, { ageDays: 14 });
const stuckScreen = journey('stuck-screen', CanonicalStage.SCREEN, { ageDays: 9, votes: { yes: 1, no: 0 } });
const mixed = journey('mixed', CanonicalStage.HM_SCREEN, { ageDays: 12, feedback: 'mixed', votes: { yes: 1, no: 1 } });
const card: ScorecardChaseRow = { candidateId: 'close', reqId: 'r1', eventId: 'e1', stage: 'ONSITE', interviewAt: new Date('2026-10-27T12:00:00').getTime(), daysWaiting: 4, interviewerId: 'gh-hm-9', interviewName: 'Onsite panel', chaserId: 'gh-recruiter-1' };
const brief = buildPhoneBrief({
  rows: [row],
  evidenceFor: () => evidence([close, untimed, atOffer, stuck, stuckScreen, mixed], [stuck, stuckScreen, mixed]),
  config: DEFAULT_CONFIG, requisitions: [role], users, owedScorecards: [card],
});
const cutoff = new Date('2026-10-31T12:00:00');
// One application's Presentation on Oct 20: five panelists, each on their own interview record; one more card on Oct 22.
const panelCards: ScorecardChaseRow[] = [
  ...panelists.map((person, i) => ({ ...card, eventId: `pres-${i}`, interviewerId: person.user_id, interviewName: 'Presentation', interviewAt: new Date(`2026-10-20T${10 + i}:00:00`).getTime(), daysWaiting: i === 1 ? 6 : 5 })),
  { ...card, eventId: 'pres-later', interviewerId: 'gh-int-1', interviewName: 'Presentation', interviewAt: new Date('2026-10-22T10:00:00').getTime(), daysWaiting: 3 },
];
const panelBrief = buildPhoneBrief({
  rows: [row],
  evidenceFor: () => evidence([close], []),
  config: DEFAULT_CONFIG, requisitions: [role], users, owedScorecards: panelCards,
});

let openEvidence: jest.Mock;
let here = '';
function Probe() { here = useLocation().pathname; return null; }
function panelTree(node: React.ReactNode) {
  return (
    <MemoryRouter initialEntries={['/diagnose/hiring-managers/gh-hm-2']}>
      <DataMaskingProvider>
        <Routes><Route path="*" element={<>{node}<Probe /></>} /></Routes>
      </DataMaskingProvider>
    </MemoryRouter>
  );
}
function renderPanel(node: React.ReactNode) {
  return render(panelTree(node));
}

beforeEach(() => {
  localStorage.clear();
  openEvidence = jest.fn();
  useEvidence.mockReturnValue({ openEvidence, closeEvidence: jest.fn() });
  useIsMobile.mockReturnValue(false);
  useDashboard.mockReturnValue({
    state: { dataStore: { requisitions: [role], candidates: [close, untimed, atOffer, stuck, stuckScreen, mixed].map(item => item.candidate), events: [], users, config: DEFAULT_CONFIG }, filters: {} },
    storeWithReviewQueues: undefined,
    bookedKits: undefined,
  });
});

describe('needsAMoveRows', () => {
  it('lists each thing once, in the groups\' order then the brief\'s, with whose move and why', () => {
    const rows = needsAMoveRows(brief);
    expect(rows.map(item => [item.group, item.candidateId])).toEqual([
      ['offer-not-sent', 'at-offer'],
      // Stuck after a yes is a subset of waiting: listed once, under its own group.
      ...brief.stuckAfterYes.map(item => ['stuck-after-yes', item.candidate.candidate_id]),
      ...brief.waiting.filter(item => !brief.stuckAfterYes.includes(item)).map(item => ['waiting', item.candidate.candidate_id]),
      ['scorecard', 'close'],
    ]);
    expect(new Set(rows.map(item => item.key)).size).toBe(rows.length);
    const scorecard = rows[rows.length - 1];
    expect(scorecard).toMatchObject({ stageLabel: 'Onsite', interviewName: 'Onsite panel', days: 4, owner: { id: 'gh-hm-9', kind: 'interviewer' }, roleTitle: 'Build Engineer' });
    expect(scorecard.cards).toEqual([card]);
    expect(needsAMoveReason(scorecard)).toBe('Scorecard owed');
    const waiting = rows.find(item => item.candidateId === 'mixed')!;
    expect(waiting).toMatchObject({ group: 'waiting', stageLabel: 'HM screen', interviewName: null, days: 12, usualDays: 4, owner: { id: 'gh-hm-2', kind: 'hm' }, owners: [{ id: 'gh-hm-2', kind: 'hm' }] });
  });

  it('lists the cards owed on one interview as one row, whoever owes them and whatever record each sits on', () => {
    const rows = needsAMoveRows(panelBrief).filter(row => row.group === 'scorecard');
    // Five panelists on one Presentation, each on their own interview record, and one card on another day.
    expect(rows).toHaveLength(2);
    const [panel, later] = rows;
    expect(panel.cards).toHaveLength(5);
    expect(panel.owners.map(owner => owner.id).sort()).toEqual(panelists.map(person => person.user_id).sort());
    expect(needsAMoveReason(panel)).toBe('5 scorecards owed');
    // Waiting is the oldest card's.
    expect(panel).toMatchObject({ interviewName: 'Presentation', stageLabel: 'Onsite', days: 6 });
    expect(panel.card?.daysWaiting).toBe(6);
    expect(needsAMoveReason(later)).toBe('Scorecard owed');
    expect(later.cards).toHaveLength(1);
  });
});

describe('waitWords and stageWord', () => {
  it('say the days, then what they are held against and the date they run from', () => {
    expect(waitWords({ days: 12, usualDays: 4, since: new Date('2026-10-27T12:00:00') })).toEqual({ main: '12 days', detail: 'usually 4 days · since Oct 27' });
    expect(waitWords({ days: 1, usualDays: 0.4, since: null })).toEqual({ main: '1 day', detail: 'usually under a day' });
    expect(waitWords({ days: null, usualDays: null, since: null, interviewName: null })).toEqual({ main: '–', detail: 'not recorded' });
    // A scorecard: the interview and its day.
    expect(waitWords({ days: 4, usualDays: null, since: new Date('2026-09-25T12:00:00'), interviewName: 'Presentation' })).toEqual({ main: '4 days', detail: 'Presentation · Sep 25' });
  });

  it('names the canonical stages and passes an ATS stage name through as written', () => {
    expect(['LEAD', 'APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL', 'OFFER', 'HIRED', 'REJECTED', 'WITHDREW'].map(stageWord))
      .toEqual(['Lead', 'Applied', 'Recruiter screen', 'HM screen', 'Onsite', 'Final', 'Offer', 'Hired', 'Rejected', 'Withdrew']);
    expect(stageWord('Take_home exercise')).toBe('Take_home exercise');
    expect(stageWord('toString')).toBe('toString');
  });
});

describe('NeedsAMovePanel', () => {
  it('shows each row with its reason, the wait against the usual one with its date, and whose move; names link to their pages', () => {
    renderPanel(<NeedsAMovePanel brief={brief} cutoff={cutoff} from="Hiring manager" />);
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(needsAMoveRows(brief).length);
    const mixedRow = rows.find(item => item.textContent?.includes('Application mixed'))!;
    expect(mixedRow.textContent).toContain('Past usual time');
    // The days on one line, what they are held against and the date under them.
    const mixedWait = within(mixedRow).getByText('12 days');
    expect(mixedWait.className).toContain('whitespace-nowrap');
    expect(mixedRow.textContent).toContain('usually 4 days · since Oct 28');
    // The detail breaks only between its parts: the date stays whole.
    expect(within(mixedRow).getByText('since Oct 28').className).toContain('whitespace-nowrap');
    expect(within(mixedRow).getByText('HM screen')).toBeTruthy();
    // Their move, on their own page: the name is text, not a second entry for this page in the history.
    expect(within(mixedRow).queryByRole('button', { name: 'Harper Manager' })).toBeNull();
    expect(within(mixedRow).getByText('Harper Manager')).toBeTruthy();
    const scorecardRow = rows.find(item => item.textContent?.includes('Scorecard owed'))!;
    // A scorecard: the stage in the Stage column, the interview and its day under the wait.
    expect(within(scorecardRow).getByText('Onsite')).toBeTruthy();
    expect(within(scorecardRow).getByText('4 days')).toBeTruthy();
    expect(scorecardRow.textContent).toContain('Onsite panel · Oct 27');
    expect(within(scorecardRow).getByText('Onsite panel')).toBeTruthy();
    fireEvent.click(within(scorecardRow).getByRole('button', { name: 'Build Engineer' }));
    expect(here).toBe('/open-req-status/r1');
    expect(openEvidence).not.toHaveBeenCalled();
  });

  it('shows one row per interview: how many cards, two names then +N, and a drawer with every card', () => {
    renderPanel(<NeedsAMovePanel brief={panelBrief} cutoff={cutoff} />);
    const count = needsAMoveRows(panelBrief).length;
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(count);
    const panelRow = rows.find(item => item.textContent?.includes('5 scorecards owed'))!;
    expect(rows.filter(item => /scorecards? owed/i.test(item.textContent ?? ''))).toHaveLength(2);
    expect(within(panelRow).getAllByRole('button', { name: /^Panelist / })).toHaveLength(2);
    expect(within(panelRow).getByText('+3')).toBeTruthy();
    expect(within(panelRow).getByText('6 days')).toBeTruthy();
    expect(panelRow.textContent).toContain('Presentation · Oct 20');
    fireEvent.click(within(panelRow).getAllByRole('cell')[3]);
    const request = openEvidence.mock.calls[0][0] as EvidenceRequest;
    expect(request.title).toBe('Presentation · Build Engineer');
    expect(request.description).toMatch(/^5 scorecards owed on this interview by /);
    expect(request.sections[0].rows).toHaveLength(5);
    expect(request.sections[0].rows.map(item => item.reason).sort()).toEqual(panelists.map(person => `Owed by ${person.name}`).sort());
    expect(request.sections[0].shape).toBe('rule');
    expect(request.sections[0].rows.every(item => item.measure?.value !== undefined)).toBe(true);
    // The count and its drawer's title count moves (here, two interviews); the drawer lists every card, under a label that says so.
    fireEvent.click(screen.getByRole('button', { name: `Needs a move: ${count}. See every row` }));
    const all = openEvidence.mock.calls[1][0] as EvidenceRequest;
    expect(all.title).toBe(`Needs a move · ${count}`);
    const scorecards = all.sections.find(section => section.key === 'scorecard')!;
    expect(scorecards.label).toBe(SCORECARD_CARDS_LABEL);
    expect(scorecards.label).toContain('every card');
    expect(scorecards.rows).toHaveLength(panelCards.length);
    // Each card names who owes it, so one interview's cards never read as duplicates.
    expect(scorecards.rows.every(item => /^Owed by /.test(item.reason ?? ''))).toBe(true);
    expect(all.description).toBe('Who needs a move, and whose move it is.');
  });

  it('names the page\'s own person as text, never a link, and leaves the role out on the role\'s page', () => {
    renderPanel(<NeedsAMovePanel brief={panelBrief} cutoff={cutoff} self="gh-int-2" showRole={false} />);
    expect(screen.queryByRole('columnheader', { name: /Role/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Build Engineer' })).toBeNull();
    const panelRow = within(screen.getByRole('table')).getAllByRole('row').find(item => item.textContent?.includes('5 scorecards owed'))!;
    expect(within(panelRow).queryByRole('button', { name: 'Panelist Two' })).toBeNull();
    expect(within(panelRow).getByText('Panelist Two')).toBeTruthy();
  });

  it('opens every row it counted from the count, one section per group, and a row from the row', () => {
    renderPanel(<NeedsAMovePanel brief={brief} cutoff={cutoff} />);
    const count = needsAMoveRows(brief).length;
    fireEvent.click(screen.getByRole('button', { name: `Needs a move: ${count}. See every row` }));
    const request = openEvidence.mock.calls[0][0] as EvidenceRequest;
    expect(request.title).toBe(`Needs a move · ${count}`);
    expect(request.sections.map(section => section.key)).toEqual(['offer-not-sent', 'stuck-after-yes', 'waiting', 'scorecard']);
    expect(request.sections.reduce((sum, section) => sum + section.rows.length, 0)).toBe(count);
    fireEvent.click(screen.getAllByText('Stage')[0]);
    const firstRow = within(screen.getByRole('table')).getAllByRole('row')[1];
    fireEvent.click(within(firstRow).getAllByRole('cell')[3]);
    expect(openEvidence).toHaveBeenCalledTimes(2);
  });

  it('says one sentence when nothing waits, with no count to open, and shapes rows while the brief is built', () => {
    const empty = { ...brief, closeToOffer: [], stuckAfterYes: [], waiting: [], people: [] };
    const { unmount } = renderPanel(<NeedsAMovePanel brief={empty} cutoff={cutoff} />);
    expect(screen.getByText('Nothing is waiting on a move right now.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /See every row/ })).toBeNull();
    unmount();
    useIsMobile.mockReturnValue(true);
    const phone = renderPanel(<NeedsAMovePanel brief={empty} cutoff={cutoff} />);
    // Only the "?": no count to open, no row.
    expect(within(screen.getByRole('region', { name: 'Needs a move' })).queryAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual(['About Needs a move']);
    phone.unmount();
    useIsMobile.mockReturnValue(false);
    renderPanel(<NeedsAMovePanel brief={null} />);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('stacks rows below 768px, one button each, the count opening every row', () => {
    useIsMobile.mockReturnValue(true);
    renderPanel(<NeedsAMovePanel brief={brief} cutoff={cutoff} />);
    expect(screen.queryByRole('table')).toBeNull();
    const list = screen.getByRole('region', { name: 'Needs a move' });
    // The header's count, its "?" beside the title (never inside the count's button), then one button per row.
    const header = within(list).getByRole('button', { name: `Needs a move: ${needsAMoveRows(brief).length}. See every row` });
    const help = within(list).getByRole('button', { name: 'About Needs a move' });
    expect(header.contains(help)).toBe(false);
    const buttons = within(list).getAllByRole('button').filter(button => button !== header && button !== help);
    expect(buttons).toHaveLength(Math.min(needsAMoveRows(brief).length, 5));
    // Nothing inside a row links: the row is the one button.
    for (const button of buttons) expect(within(button).queryAllByRole('button')).toHaveLength(0);
    const mixedRow = buttons.find(button => button.textContent?.includes('Application mixed'))!;
    expect(within(mixedRow).getByText('Build Engineer')).toBeTruthy();
    expect(within(mixedRow).getByText('HM screen')).toBeTruthy();
    expect(within(mixedRow).getByText('12 days')).toBeTruthy();
    expect(within(mixedRow).getByText('usually 4 days · since Oct 28')).toBeTruthy();
    expect(within(mixedRow).getByText('waiting on Harper Manager')).toBeTruthy();
    // A plain reason is text, the two to act on first keep their badge.
    expect(within(mixedRow).getByText('Past usual time').className).toContain('text-foreground');
    fireEvent.click(buttons[0]);
    expect((openEvidence.mock.calls[0][0] as EvidenceRequest).actions?.map(action => action.label)).toEqual(['Open the role', 'Open the candidate']);
  });

  it('keeps the count of the rest beside the names on a phone, where the names may be cut', () => {
    useIsMobile.mockReturnValue(true);
    renderPanel(<NeedsAMovePanel brief={panelBrief} cutoff={cutoff} />);
    const panelRow = within(screen.getByRole('region', { name: 'Needs a move' })).getAllByRole('button').find(button => button.textContent?.includes('5 scorecards owed'))!;
    expect(within(panelRow).getByText(/^waiting on Panelist \w+, Panelist \w+$/).className).toContain('truncate');
    expect(within(panelRow).getByText('+3').className).toContain('shrink-0');
    expect(within(panelRow).getByText('Presentation · Oct 20')).toBeTruthy();
  });

  it('starts a phone at five rows and shows the rest 25 at a time, the role line left out on the role\'s page', () => {
    useIsMobile.mockReturnValue(true);
    const owed = buildPhoneBrief({
      rows: [row], evidenceFor: () => evidence([], []), config: DEFAULT_CONFIG, requisitions: [role], users,
      owedScorecards: Array.from({ length: 12 }, (_, i) => ({ ...card, candidateId: `owed-${i}`, eventId: `owed-e${i}` })),
    });
    renderPanel(<NeedsAMovePanel brief={owed} cutoff={cutoff} showRole={false} />);
    const list = screen.getByRole('region', { name: 'Needs a move' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(within(list).queryByText('Build Engineer')).toBeNull();
    fireEvent.click(within(list).getByRole('button', { name: 'Show 7 more' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(12);
    expect(within(list).queryByRole('button', { name: /^Show / })).toBeNull();
  });
});

describe('CloseToOfferPanel', () => {
  it('lists close to offer, then the untimed, with votes, the phone\'s offer chance and the next interview', () => {
    renderPanel(<CloseToOfferPanel brief={brief} cutoff={cutoff} />);
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    // At Offer with nothing sent is Needs a move's first row, so it is left out here: rows, count and drawer alike.
    const listed = [...brief.closeToOffer, ...brief.closeToOfferUntimed].filter(item => !item.offerNotSent);
    expect(listed.length).toBeLessThan(brief.closeToOffer.length + brief.closeToOfferUntimed.length);
    expect(rows.map(item => within(item).getAllByRole('cell')[0].textContent?.replace('Application ', ''))).toEqual(listed.map(item => item.candidate.candidate_id));
    expect(rows[rows.length - 1].textContent).toContain('Application untimed');
    const closeRow = rows.find(item => item.textContent?.includes('Application close'))!;
    expect(closeRow.textContent).toContain('3 yes');
    expect(closeRow.textContent).toContain('62%');
    expect(closeRow.textContent).toContain('Nov 4');
    expect(screen.queryByText('Application at-offer')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `Close to offer: ${listed.length}. See them all with their scorecards` }));
    const request = openEvidence.mock.calls[0][0] as EvidenceRequest;
    expect(request.sections[0].rows).toHaveLength(rows.length);
    expect(request.description).toContain('listed under Needs a move');
  });

  it('lists the offers not sent, as Needs a move words them, when asked to', () => {
    renderPanel(<CloseToOfferPanel brief={brief} cutoff={cutoff} omitOfferNotSent={false} />);
    const atOfferRow = within(screen.getByRole('table')).getAllByRole('row').find(item => item.textContent?.includes('Application at-offer'))!;
    expect(within(atOfferRow).getByText('Offer not sent')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Close to offer: \d+\. See them all/ }));
    expect((openEvidence.mock.calls[0][0] as EvidenceRequest).sections[0].rows).toHaveLength(brief.closeToOffer.length + brief.closeToOfferUntimed.length);
  });

  it('uses the phone\'s own rows below 768px, the role line left out on the role\'s page', () => {
    useIsMobile.mockReturnValue(true);
    const { unmount } = renderPanel(<CloseToOfferPanel brief={brief} cutoff={cutoff} />);
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText('62%')).toBeTruthy();
    expect(screen.getAllByText('Build Engineer').length).toBeGreaterThan(0);
    unmount();
    renderPanel(<CloseToOfferPanel brief={brief} cutoff={cutoff} showRole={false} />);
    expect(screen.queryByText('Build Engineer')).toBeNull();
  });

  it('is one header row, "None right now", when nobody is close: no count to open, no body, no rule', () => {
    const none = { ...brief, closeToOffer: [], closeToOfferUntimed: [] };
    const { unmount } = renderPanel(<CloseToOfferPanel brief={none} cutoff={cutoff} />);
    const panel = screen.getByRole('region', { name: 'Close to offer' });
    expect(screen.queryByRole('button', { name: /See them all/ })).toBeNull();
    expect(within(panel).getByText('None right now')).toBeTruthy();
    expect(within(panel).queryByRole('table')).toBeNull();
    expect(within(panel).queryByText(/Nobody at onsite/)).toBeNull();
    expect(within(panel).getByRole('button', { name: 'About Close to offer' })).toBeTruthy();
    // The header's rule and margin are taken off: the wrapper clears them.
    expect(panel.firstElementChild?.className).toContain('[&>div]:border-0');
    unmount();
    // A phone says it in the count's place, with the "?" and no rows.
    useIsMobile.mockReturnValue(true);
    renderPanel(<CloseToOfferPanel brief={none} cutoff={cutoff} />);
    const list = screen.getByRole('region', { name: 'Close to offer' });
    expect(within(list).getByText('None right now')).toBeTruthy();
    expect(within(list).queryAllByRole('listitem')).toHaveLength(0);
    expect(within(list).getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual(['About Close to offer']);
  });

  it('leaves "Open the role" out of a row\'s drawer on the role\'s own page', () => {
    renderPanel(<CloseToOfferPanel brief={brief} cutoff={cutoff} showRole={false} />);
    const closeRow = within(screen.getByRole('table')).getAllByRole('row').find(item => item.textContent?.includes('Application close'))!;
    fireEvent.click(within(closeRow).getAllByRole('cell')[1]);
    expect((openEvidence.mock.calls[0][0] as EvidenceRequest).actions?.map(action => action.label)).toEqual(['Open the candidate']);
  });
});

describe('a later page whose rows shrink', () => {
  // A master filter or another person on the same page: fewer rows, same panel.
  const owedBrief = (n: number) => buildPhoneBrief({
    rows: [row], evidenceFor: () => evidence([], []), config: DEFAULT_CONFIG, requisitions: [role], users,
    owedScorecards: Array.from({ length: n }, (_, i) => ({ ...card, candidateId: `owed-${i}`, eventId: `owed-e${i}` })),
  });
  const nearBrief = (n: number) => {
    const near = Array.from({ length: n }, (_, i) => journey(`near-${i}`, CanonicalStage.ONSITE, { ageDays: 1 }));
    return buildPhoneBrief({ rows: [row], evidenceFor: () => evidence(near, []), config: DEFAULT_CONFIG, requisitions: [role], users, owedScorecards: [] });
  };
  const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);

  it('Needs a move pages ten rows at a time and shows the last page left, never an empty table', () => {
    const view = renderPanel(<NeedsAMovePanel brief={owedBrief(60)} cutoff={cutoff} />);
    expect(bodyRows()).toHaveLength(10);
    for (let i = 0; i < 5; i++) fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(bodyRows()).toHaveLength(10);
    expect(screen.getByText('6 / 6')).toBeTruthy();
    // 25 left: the sixth page is gone, so the third shows.
    view.rerender(panelTree(<NeedsAMovePanel brief={owedBrief(25)} cutoff={cutoff} />));
    expect(bodyRows()).toHaveLength(5);
    expect(screen.getByText('3 / 3')).toBeTruthy();
    // 10 left: one page, every row on it.
    view.rerender(panelTree(<NeedsAMovePanel brief={owedBrief(10)} cutoff={cutoff} />));
    expect(bodyRows()).toHaveLength(10);
  });

  it('Close to offer pages ten rows at a time and shows the rows left, never an empty table', () => {
    const view = renderPanel(<CloseToOfferPanel brief={nearBrief(25)} cutoff={cutoff} />);
    expect(bodyRows()).toHaveLength(10);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(bodyRows()).toHaveLength(5);
    view.rerender(panelTree(<CloseToOfferPanel brief={nearBrief(10)} cutoff={cutoff} />));
    expect(bodyRows()).toHaveLength(10);
  });
});

describe('Needs a move on the role\'s own page: scorecards folded, the parked line', () => {
  const at = (day: number, hour: number) => new Date(`2026-10-${day}T${String(hour).padStart(2, '0')}:00:00`).getTime();
  // One application owes 6 cards on its Presentation (Oct 20) and 3 on its Final panel (Oct 22).
  const sixCards: ScorecardChaseRow[] = [
    ...panelists.map((person, i) => ({ ...card, eventId: `pres-${i}`, interviewerId: person.user_id, interviewName: 'Presentation', interviewAt: at(20, 10 + i), daysWaiting: i === 0 ? 9 : 8 })),
    { ...card, eventId: 'pres-5', interviewerId: 'gh-hm-9', interviewName: 'Presentation', interviewAt: at(20, 16), daysWaiting: 8 },
  ];
  const threeCards: ScorecardChaseRow[] = panelists.slice(0, 3).map((person, i) => ({ ...card, eventId: `final-${i}`, stage: 'FINAL' as const, interviewerId: person.user_id, interviewName: 'Final panel', interviewAt: at(22, 10 + i), daysWaiting: 6 }));
  // Another application owes one card on each of two interviews; a third owes one card on one.
  const twoInterviews: ScorecardChaseRow[] = [
    { ...card, candidateId: 'mixed', eventId: 'hm-1', stage: 'HM_SCREEN', interviewerId: 'gh-hm-2', interviewName: 'HM interview', interviewAt: at(25, 10), daysWaiting: 5 },
    { ...card, candidateId: 'mixed', eventId: 'hm-2', stage: 'HM_SCREEN', interviewerId: 'gh-hm-2', interviewName: 'Case study', interviewAt: at(26, 10), daysWaiting: 4 },
  ];
  const single: ScorecardChaseRow = { ...card, candidateId: 'stuck', eventId: 'single', interviewAt: at(27, 10), daysWaiting: 3 };
  const parked = journey('parked', CanonicalStage.SCREEN, { ageDays: 40, feedback: 'none' as ApplicationJourney['feedback'], votes: { yes: 0, no: 0 } });
  const roleBrief = buildPhoneBrief({
    rows: [row],
    evidenceFor: () => evidence([close, parked], []),
    config: DEFAULT_CONFIG, requisitions: [role], users, owedScorecards: [...sixCards, ...threeCards, ...twoInterviews, single],
  });
  const moves = needsAMoveRows(roleBrief);
  const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
  const rowWith = (text: string) => bodyRows().find(item => item.textContent?.includes(text))!;

  it('folds one application\'s scorecard rows into one, oldest first, and passes every other row through', () => {
    expect(moves).toHaveLength(5);
    const display = groupScorecardsByApplication(moves);
    expect(display.map(item => item.kind).sort()).toEqual(['group', 'group', 'row']);
    const groups = display.filter(item => item.kind === 'group');
    expect(groups).toHaveLength(2);
    const presentation = groups.find(item => item.kind === 'group' && item.candidateId === 'close')!;
    if (presentation.kind !== 'group') throw new Error('not a group');
    expect(presentation.cards).toHaveLength(9);
    expect(presentation.children.map(child => child.interviewName)).toEqual(['Presentation', 'Final panel']);
    expect(presentation.interviews).toEqual(['Presentation', 'Final panel']);
    expect(presentation).toMatchObject({ days: 9, stageLabel: 'Final', key: 'scorecard-app:close\u0000r1' });
    expect(presentation.since?.getDate()).toBe(20);
    expect(presentation.owners.map(owner => owner.id).sort()).toEqual([...panelists.map(person => person.user_id), 'gh-hm-9'].sort());
    expect(presentation.order).toBe(Math.min(...presentation.children.map(child => child.order)));
    // Every move is in exactly one display row.
    expect(display.reduce((sum, item) => sum + (item.kind === 'group' ? item.children.length : 1), 0)).toBe(moves.length);
  });

  it('shows one row per application, the count still counting moves, and opens each interview under its row', () => {
    renderPanel(<NeedsAMovePanel brief={roleBrief} cutoff={cutoff} showRole={false} groupScorecards />);
    // The header counts moves, as on every page.
    expect(screen.getByRole('button', { name: `Needs a move: ${moves.length}. See every row` })).toBeTruthy();
    expect(bodyRows()).toHaveLength(3);
    const parent = rowWith('9 scorecards owed');
    expect(within(parent).getByText('9 scorecards owed').className).toContain('text-foreground');
    expect(within(parent).getByText('Presentation, Final panel')).toBeTruthy();
    expect(within(parent).getByText('Final')).toBeTruthy();
    expect(within(parent).getByText('9 days')).toBeTruthy();
    expect(within(parent).getByText('since Oct 20')).toBeTruthy();
    expect(within(parent).getByText('+4')).toBeTruthy();
    expect(rowWith('2 scorecards owed')).toBeTruthy();
    expect(rowWith('Scorecard owed')).toBeTruthy();

    const toggle = within(parent).getByRole('button', { name: 'Show each interview' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    // The chevron opens the row; it does not open the drawer.
    expect(openEvidence).not.toHaveBeenCalled();
    expect(within(rowWith('9 scorecards owed')).getByRole('button', { name: 'Show each interview' }).getAttribute('aria-expanded')).toBe('true');
    expect(bodyRows()).toHaveLength(5);

    // Sorting moves the folded rows; an application's interviews stay under it.
    for (const column of ['Waiting', 'Stage', 'Whose move', 'Reason']) {
      fireEvent.click(screen.getAllByText(column)[0]);
      const rows = bodyRows();
      const index = rows.findIndex(item => item.textContent?.includes('9 scorecards owed'));
      const children = rows.slice(index + 1, index + 3);
      expect(children.map(item => (item.textContent?.includes('Presentation') ? 'Presentation' : item.textContent?.includes('Final panel') ? 'Final panel' : '?'))).toEqual(['Presentation', 'Final panel']);
      for (const child of children) {
        expect(within(child).getAllByRole('cell')[0].querySelector('.pl-6')).not.toBeNull();
        expect(child.getAttribute('tabindex')).toBe('0');
      }
    }

    // An opened interview opens as its own row does, without "Open the role" on the role's page.
    const child = bodyRows().find(item => item.textContent?.includes('6 scorecards owed'))!;
    fireEvent.click(within(child).getAllByRole('cell')[3]);
    const request = openEvidence.mock.calls[0][0] as EvidenceRequest;
    expect(request.title).toBe('Presentation · Build Engineer');
    expect(request.sections[0].rows).toHaveLength(6);
    expect(request.actions?.map(action => action.label)).toEqual(['Open the candidate']);
  });

  it('lists every owed card in the drawer: 6 + 3 cards give 9 lines, under a label that says they are cards', () => {
    renderPanel(<NeedsAMovePanel brief={roleBrief} cutoff={cutoff} showRole={false} groupScorecards />);
    // The folded row opens every card on its interviews.
    fireEvent.click(within(rowWith('9 scorecards owed')).getAllByRole('cell')[3]);
    const folded = openEvidence.mock.calls[0][0] as EvidenceRequest;
    // The title counts what the row says: 9 cards, on 2 interviews.
    expect(folded.title).toBe('Scorecards owed · 9');
    expect(folded.description).toBe('9 scorecards owed on 2 interviews.');
    expect(folded.sections).toHaveLength(1);
    expect(folded.sections[0].label).toBe(SCORECARD_CARDS_LABEL);
    expect(folded.sections[0].rows).toHaveLength(9);
    // Every line names its interviewer and its interview.
    const owedBy = [...sixCards, ...threeCards].map(owed => `Owed by ${users.find(user => user.user_id === owed.interviewerId)!.name}`);
    expect(folded.sections[0].rows.map(item => item.reason).sort()).toEqual(owedBy.sort());
    expect(folded.sections[0].rows.map(item => item.currentStage).sort()).toEqual([...Array(3).fill('Final panel'), ...Array(6).fill('Presentation')]);
    expect(folded.actions?.map(action => action.label)).toEqual(['Open the candidate']);
    // The count opens every move's rows: the title counts moves, the scorecard section every card.
    fireEvent.click(screen.getByRole('button', { name: `Needs a move: ${moves.length}. See every row` }));
    const all = openEvidence.mock.calls[1][0] as EvidenceRequest;
    expect(all.title).toBe(`Needs a move · ${moves.length}`);
    const scorecards = all.sections.find(section => section.key === 'scorecard')!;
    expect(scorecards.rows).toHaveLength(9 + 2 + 1);
    expect(scorecards.label).toContain('every card');
    expect(scorecards.rows.every(item => /^Owed by /.test(item.reason ?? ''))).toBe(true);
  });

  it('pages the folded rows and says the pager counts rows', () => {
    const many = buildPhoneBrief({
      rows: [row], evidenceFor: () => evidence([], []), config: DEFAULT_CONFIG, requisitions: [role], users,
      owedScorecards: Array.from({ length: 12 }, (_, i) => [
        { ...card, candidateId: `app-${i}`, eventId: `a-${i}`, interviewName: 'Presentation' },
        { ...card, candidateId: `app-${i}`, eventId: `b-${i}`, interviewName: 'Final panel', stage: 'FINAL' as const },
      ]).flat(),
    });
    renderPanel(<NeedsAMovePanel brief={many} cutoff={cutoff} showRole={false} groupScorecards />);
    expect(screen.getByRole('button', { name: 'Needs a move: 24. See every row' })).toBeTruthy();
    expect(bodyRows()).toHaveLength(10);
    expect(screen.getByText((_, element) => element?.tagName === 'SPAN' && element.textContent === '1–10 of 12 rows')).toBeTruthy();
    // Opening a row adds its interviews under it without taking a place on the page.
    fireEvent.click(screen.getAllByRole('button', { name: 'Show each interview' })[0]);
    expect(bodyRows()).toHaveLength(12);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(bodyRows()).toHaveLength(2);
  });

  it('says how many rows it shows under fewer than a page of folded rows, beside the header\'s count of moves', () => {
    renderPanel(<NeedsAMovePanel brief={roleBrief} cutoff={cutoff} showRole={false} groupScorecards />);
    expect(screen.getByRole('button', { name: `Needs a move: ${moves.length}. See every row` })).toBeTruthy();
    expect(bodyRows()).toHaveLength(3);
    expect(screen.getByText('1–3 of 3 rows')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Next page' })).toBeNull();
    // Opening a row adds its interviews without changing the count of rows.
    fireEvent.click(screen.getAllByRole('button', { name: 'Show each interview' })[0]);
    expect(screen.getByText('1–3 of 3 rows')).toBeTruthy();
  });

  it('opens the parked from a line under the list, the phone home\'s own list', () => {
    const { unmount } = renderPanel(<NeedsAMovePanel brief={roleBrief} cutoff={cutoff} showRole={false} groupScorecards showParked />);
    expect(roleBrief.parked).toHaveLength(1);
    const line = screen.getByRole('button', { name: '1 parked 30+ days, nothing booked' });
    expect(line.className).toContain('min-h-[44px]');
    fireEvent.click(line);
    const request = openEvidence.mock.calls[0][0] as EvidenceRequest;
    expect(request.title).toBe('Parked 30+ days · 1');
    expect(request.description).toBe('30 days or more in their stage with nothing booked. Most likely need closing in Greenhouse.');
    expect(request.sections[0].rows).toHaveLength(1);
    unmount();
    // On a phone it sits under the rows, above Show more.
    useIsMobile.mockReturnValue(true);
    renderPanel(<NeedsAMovePanel brief={roleBrief} cutoff={cutoff} showRole={false} groupScorecards showParked />);
    expect(within(screen.getByRole('region', { name: 'Needs a move' })).getByRole('button', { name: '1 parked 30+ days, nothing booked' })).toBeTruthy();
  });

  it('leaves anyone parked at Offer with nothing sent off the parked line: the role page\'s outcome callout names them', () => {
    const atOffer = { ...roleBrief.parked[0], offerNotSent: true };
    renderPanel(<NeedsAMovePanel brief={{ ...roleBrief, parked: [...roleBrief.parked, atOffer] }} cutoff={cutoff} showRole={false} groupScorecards showParked />);
    expect(screen.getByRole('button', { name: '1 parked 30+ days, nothing booked' })).toBeTruthy();
  });

  it('folds on a phone too: how many cards, the stage and the wait, then since when and whose move', () => {
    useIsMobile.mockReturnValue(true);
    renderPanel(<NeedsAMovePanel brief={roleBrief} cutoff={cutoff} showRole={false} groupScorecards />);
    const list = screen.getByRole('region', { name: 'Needs a move' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    const folded = within(list).getAllByRole('button').find(button => button.textContent?.includes('Scorecards owed ×9'))!;
    expect(folded.textContent).toContain('Scorecards owed ×9 · Final · 9 days');
    expect(within(folded).getByText(/^since Oct 20 · waiting on Panelist \w+, Panelist \w+$/)).toBeTruthy();
    expect(within(folded).getByText('+4')).toBeTruthy();
    fireEvent.click(folded);
    expect((openEvidence.mock.calls[0][0] as EvidenceRequest).sections[0].rows).toHaveLength(9);
  });

  it('is opt-in: other pages keep one row per interview and no parked line', () => {
    renderPanel(<NeedsAMovePanel brief={roleBrief} cutoff={cutoff} />);
    expect(bodyRows()).toHaveLength(moves.length);
    expect(screen.queryByRole('button', { name: 'Show each interview' })).toBeNull();
    expect(screen.queryByRole('button', { name: /parked 30\+ days/ })).toBeNull();
    // A row's drawer there still leads with "Open the role".
    fireEvent.click(within(rowWith('Case study')).getAllByRole('cell')[3]);
    expect((openEvidence.mock.calls[0][0] as EvidenceRequest).actions?.map(action => action.label)).toEqual(['Open the role', 'Open the candidate']);
  });
});
