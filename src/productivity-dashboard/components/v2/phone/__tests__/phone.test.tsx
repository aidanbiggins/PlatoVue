// The phone home: its screens' order and counts, every list's count equal to
// the rows it opens, the nudge note's words, and the screen addresses.
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { buildPhoneBrief } from '../../../../services/phoneBriefService';
import type { OpenReqRow } from '../../../../services/openReqStatusService';
import type { ApplicationJourney, ReqPipelineEvidence, StageEvidence } from '../../../../services/openReqPipelineEvidence';
import { PIPELINE_STAGES, type PipelineStage } from '../../../../services/openReqStageVisibility';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { CandidateDisposition, CanonicalStage, RequisitionStatus } from '../../../../types/entities';
import type { Candidate, Requisition, User } from '../../../../types/entities';
import type { ScorecardChaseRow } from '../../../../types/recruiterProductivityTypes';
import { evidenceLookup } from '../../../../services/evidenceRows';
import { PhoneToday, type PhoneScreenProps } from '../PhoneScreens';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { candidateListRequest, peopleRequest, personRequest, rolesRequest } from '../phoneEvidence';
import { isPlainAddress, nudgeNote, waitLine, votesWord } from '../phoneWords';
import { candidateListOf, phoneSectionOf, phoneSectionSearch } from '../phoneSections';
import type { PhoneData } from '../usePhoneData';
import { PhoneList } from '../phoneParts';
import { NEEDS_A_MOVE_HELP } from '../../../../help/pageHelp/entities';

const role = { req_id: 'r1', req_title: 'Build Engineer', status: RequisitionStatus.Open, recruiter_id: 'gh-recruiter-1', hiring_manager_id: 'gh-hm-2' } as Requisition;
const row = (condition: OpenReqRow['condition'] = 'Needs attention'): OpenReqRow => ({ req: role, openings: [], remaining: 2, capacityKnown: true, applications: [], stages: [], lastMovement: null, lastActivity: null, movementBusinessDays: null, signals: [], condition, managerIds: ['gh-hm-2'], ownershipVerified: true });
const candidate = (id: string, stage: PipelineStage): Candidate => ({ candidate_id: id, req_id: 'r1', disposition: CandidateDisposition.Active, current_stage: stage, applied_at: new Date('2026-09-01') } as Candidate);
const journey = (id: string, stage: PipelineStage, overrides: Partial<ApplicationJourney> = {}): ApplicationJourney => ({
  candidate: candidate(id, stage), current: stage, active: true, reached: new Map(), ageDays: 3, stageEnteredAt: new Date('2026-10-28'), observedAgeDays: 3, offerAgeDays: null, nextInterview: null,
  acceptedAt: null, plannedStart: null, outcomes: new Map(), feedback: 'positive', votes: { yes: 3, no: 0 }, stageBaseline: { medianDays: 4, sampleSize: 40, cohort: 'company' }, offerChance: null, ...overrides,
});
function evidence(current: ApplicationJourney[], stale: ApplicationJourney[]): ReqPipelineEvidence {
  const stages: StageEvidence[] = [...PIPELINE_STAGES, { key: 'Other' as const, label: 'Unmapped' }].map(stage => {
    const here = current.filter(item => item.current === stage.key);
    return { key: stage.key, label: stage.label, current: here, ever: here, recent: [], stale: stale.filter(item => item.current === stage.key), assessed: here.length, scheduled: 0, resolved: [], passed: 0, expected: null };
  });
  return { stages, accepted: [], upcomingStarts: [], staleRatio: 1.5 };
}
const users = [{ user_id: 'gh-recruiter-1', name: 'Riley Recruiter' }, { user_id: 'gh-hm-2', name: 'Harper Manager', email: 'harper@example.com' }, { user_id: 'gh-hm-9', name: 'Ivan Interviewer' }] as User[];
const close = journey('close', CanonicalStage.ONSITE, { offerChance: { rate: 0.62, total: 80, passed: 49, cohort: 'company', feedback: true, key: 'k' } });
const stuck = journey('stuck', CanonicalStage.ONSITE, { ageDays: 14 });
const stuckScreen = journey('stuck-screen', CanonicalStage.SCREEN, { ageDays: 9, votes: { yes: 1, no: 0 } });
const mixed = journey('mixed', CanonicalStage.HM_SCREEN, { ageDays: 12, feedback: 'mixed', votes: { yes: 1, no: 1 } });
const card: ScorecardChaseRow = { candidateId: 'close', reqId: 'r1', eventId: 'e1', stage: 'ONSITE', interviewAt: new Date('2026-10-27').getTime(), daysWaiting: 4, interviewerId: 'gh-hm-9', interviewName: 'Onsite panel', chaserId: 'gh-recruiter-1' };
const brief = buildPhoneBrief({ rows: [row()], evidenceFor: () => evidence([close, stuck, stuckScreen, mixed], [stuck, stuckScreen, mixed]), config: DEFAULT_CONFIG, requisitions: [role], users, owedScorecards: [card] });
const lookup = evidenceLookup([role], users);
const context = { events: [], lookup, rules: {}, now: new Date('2026-10-31') };
const candidateById = new Map([close, stuck, stuckScreen, mixed].map(item => [item.candidate.candidate_id, item.candidate]));

describe('phone Today', () => {
  const data = {
    brief, build: null, rows: [row()], cutoff: new Date('2026-10-31'), scorecardsReady: true,
    hiringOutcomes: { total: 12, comparison: { priorTotal: 9, label: 'prior 90 days', priorIds: [], rangeLabel: '', elapsedToDate: false }, completeness: { ledger: 'ready' } },
    hiresCandidates: [], pendingOffers: [candidate('offer-out', CanonicalStage.OFFER)], openings: { total: 2, known: 1, roles: 1 },
  } as unknown as PhoneData;
  const make = () => {
    const open = { candidate: jest.fn(), list: jest.fn(), person: jest.fn(), people: jest.fn(), role: jest.fn(), roles: jest.fn(), hires: jest.fn(), offers: jest.fn(), offer: jest.fn(), openings: jest.fn() };
    const props: PhoneScreenProps = { data, personName: person => person.ids[0], userName: id => (id ? users.find(user => user.user_id === id)?.name ?? null : null), open, go: jest.fn(), onAsk: jest.fn(), can: { lists: true, pulse: true, ask: true }, list: 'offer', rolesView: 'attention', shown: 25, onShowMore: jest.fn() };
    render(<DataMaskingProvider><PhoneToday {...props} /></DataMaskingProvider>);
    return props;
  };

  it('answers the three questions in order (close to offer, stuck after a yes, who to nudge), then the roles', () => {
    make();
    const order = ['today-offer', 'today-stuck', 'today-people', 'today-roles'].map(id => screen.getByTestId(id));
    for (let i = 1; i < order.length; i++) expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Each header counts its whole list.
    expect(within(screen.getByTestId('today-offer')).getAllByRole('button')[0].textContent).toContain(String(brief.closeToOffer.length));
    expect(within(screen.getByTestId('today-stuck')).getAllByRole('button')[0].textContent).toContain(String(brief.stuckAfterYes.length));
    expect(within(screen.getByTestId('today-people')).getAllByRole('button')[0].textContent).toContain(String(brief.people.length));
    expect(screen.getByTestId('phone-hires-line').textContent).toBe('12 hired, 3 more than the prior 90 days.');
    // A list's rule is its drawer's description, not a line under its title; a list of roles needing attention does not say it again on each row.
    expect(screen.queryByText(/Late stage, every scorecard yes/)).toBeNull();
    expect(within(screen.getByTestId('today-roles')).queryByText('Needs attention')).toBeNull();
  });

  it('leads each header to its full list, each row to its candidate, and each number to its rows', () => {
    const props = make();
    fireEvent.click(within(screen.getByTestId('today-stuck')).getAllByRole('button')[0]);
    expect(props.go).toHaveBeenCalledWith('candidates', { list: 'stuck' });
    fireEvent.click(within(screen.getByTestId('today-stuck')).getAllByRole('button')[1]);
    expect(props.open.candidate).toHaveBeenCalledWith(brief.stuckAfterYes[0]);
    fireEvent.click(screen.getByRole('button', { name: /^Offers out: 1/ }));
    expect(props.open.offers).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Hires: 12/ }));
    expect(props.open.hires).toHaveBeenCalled();
  });
});

describe('phone Today, what it will not claim', () => {
  const base = {
    brief, build: null, rows: [row()], cutoff: new Date('2026-10-31'), scorecardsReady: true, hiresCandidates: [], pendingOffers: [], openings: { total: 0, known: 0, roles: 0 },
  };
  const show = (outcomes: Record<string, unknown>, can = { lists: true, pulse: true, ask: true }) => {
    const props = { data: { ...base, hiringOutcomes: { total: 0, comparison: null, ...outcomes } } as unknown as PhoneData, personName: () => 'x', userName: () => null,
      open: { candidate: jest.fn(), list: jest.fn(), person: jest.fn(), people: jest.fn(), role: jest.fn(), roles: jest.fn(), hires: jest.fn(), offers: jest.fn(), offer: jest.fn(), openings: jest.fn() },
      go: jest.fn(), onAsk: jest.fn(), can, list: 'offer' as const, rolesView: 'attention' as const, shown: 25, onShowMore: jest.fn() };
    return render(<DataMaskingProvider><PhoneToday {...props} /></DataMaskingProvider>);
  };
  it('shows no hires figure while the history is read, and Unknown when it could not be', () => {
    const idle = show({ completeness: { ledger: 'idle' } });
    expect(screen.getByRole('button', { name: /^Hires: …/ })).toBeTruthy();
    idle.unmount();
    show({ completeness: { ledger: 'error' } });
    expect(screen.getByRole('button', { name: /^Hires: Unknown/ })).toBeTruthy();
    expect(screen.getByTestId('phone-hires-line').textContent).toContain('could not be read');
  });
  it('says nothing under the numbers that the Hires tile already says', () => {
    show({ total: 7, completeness: { ledger: 'ready' } });
    expect(screen.queryByTestId('phone-hires-line')).toBeNull();
    expect(screen.getByRole('button', { name: 'Hires: 7. 7 hired in this range. See who' })).toBeTruthy();
  });
  it('offers Ask only to those who may open it', () => {
    show({ completeness: { ledger: 'ready' } }, { lists: true, pulse: true, ask: false });
    expect(screen.queryByTestId('phone-ask')).toBeNull();
  });
});

describe('phone drawers', () => {
  it('open exactly the rows their list counted', () => {
    const list = candidateListRequest({ title: 'Stuck after a yes', description: '', items: brief.stuckAfterYes, context });
    expect(list.sections[0].rows).toHaveLength(brief.stuckAfterYes.length);
    expect(list.title).toBe(`Stuck after a yes · ${brief.stuckAfterYes.length}`);
    const everyone = peopleRequest({ people: brief.people, context, candidateById });
    const counted = brief.people.reduce((sum, person) => sum + person.waiting.length + person.scorecards.length, 0);
    expect(everyone.sections.reduce((sum, section) => sum + section.rows.length, 0)).toBe(counted);
    const roles = rolesRequest({ title: 'Roles', description: '', roles: brief.roles, lookup });
    expect(roles.sections[0].requisitions).toHaveLength(brief.roles.length);
  });

  it("splits a person's waits by the panel's verdict and lists the scorecards they owe", () => {
    const harper = brief.people.find(person => person.ids.includes('gh-hm-2'))!;
    const request = personRequest({ person: harper, name: 'Harper Manager · Hiring manager', context, candidateById, actions: [] });
    expect(request.sections.map(section => [section.label, section.rows.length])).toEqual([['Waiting after a yes', 1], ['Waiting past the usual time', 1]]);
    const ivan = brief.people.find(person => person.ids.includes('gh-hm-9'))!;
    const owed = personRequest({ person: ivan, name: 'Ivan', context, candidateById, actions: [] });
    expect(owed.sections.map(section => [section.label, section.rows.length])).toEqual([['Scorecards to file', 1]]);
  });
});

describe('phone words', () => {
  it('writes a nudge with roles and counts, never a candidate', () => {
    const harper = brief.people.find(person => person.ids.includes('gh-hm-2'))!;
    const note = nudgeNote(harper, 'Harper', new Map([[role.req_id, role]]));
    expect(note).toContain('Hi Harper,');
    expect(note).toContain('Build Engineer: 1 candidate at Onsite waiting past the usual time, every scorecard so far says yes (14 days)');
    expect(note).toContain('Build Engineer: 1 candidate at HM screen waiting past the usual time (12 days)');
    for (const item of [close, stuck, stuckScreen, mixed]) expect(note).not.toContain(item.candidate.candidate_id);
  });

  it('says a wait against its stage\'s usual time, and an unknown one as unknown', () => {
    expect(waitLine({ ageDays: 14, usualDays: 4, stageLabel: 'Onsite' })).toBe('14 days in Onsite · usually 4 days');
    expect(waitLine({ ageDays: 2, usualDays: 0.6, stageLabel: 'Onsite' })).toBe('2 days in Onsite · usually under a day');
    expect(waitLine({ ageDays: null, usualDays: 4, stageLabel: 'Final' })).toBe('Final · time in stage not recorded');
    expect(votesWord({ yes: 0, no: 0 })).toBe('No votes yet');
    expect(votesWord({ yes: 2, no: 1 })).toBe('2 yes, 1 no');
  });
});

describe('the nudge by email', () => {
  it('is offered only for one plain address', () => {
    expect(isPlainAddress('harper@example.com')).toBe(true);
    expect(isPlainAddress('hm@acme.com?bcc=outside@evil.test')).toBe(false);
    expect(isPlainAddress('a@x.com, b@y.com')).toBe(false);
    expect(isPlainAddress('Harper <harper@example.com>')).toBe(false);
  });
});

describe('phone addresses', () => {
  it('reads and writes the screen and list, keeping the filters', () => {
    expect(phoneSectionOf('?section=people&recruiters=a')).toBe('people');
    expect(phoneSectionOf('?section=nope')).toBe('today');
    expect(candidateListOf('?section=candidates&list=parked')).toBe('parked');
    expect(candidateListOf('')).toBe('offer');
    expect(phoneSectionSearch('recruiters=a', 'candidates', { list: 'stuck' })).toBe('?recruiters=a&section=candidates&list=stuck');
    expect(phoneSectionSearch('section=candidates&list=stuck', 'roles', { roles: 'all' })).toBe('?section=roles&roles=all');
    expect(phoneSectionSearch('recruiters=a&section=people', 'today')).toBe('?recruiters=a');
  });
});

describe('a phone list\'s "?"', () => {
  it('sits beside the title, its own button, while the rest of the header still opens every row', () => {
    const onCount = jest.fn();
    render(<PhoneList title="Needs a move" count={3} countLabel="Needs a move: 3. See every row" onCount={onCount} help={NEEDS_A_MOVE_HELP}><li>row</li></PhoneList>);
    const header = screen.getByRole('button', { name: 'Needs a move: 3. See every row' });
    const help = screen.getByRole('button', { name: 'About Needs a move' });
    expect(header.contains(help)).toBe(false);
    expect(help.closest('[class*="pointer-events-auto"]')).not.toBeNull();
    fireEvent.click(header);
    expect(onCount).toHaveBeenCalledTimes(1);
    fireEvent.click(help);
    expect(onCount).toHaveBeenCalledTimes(1);
    expect(screen.getByText(NEEDS_A_MOVE_HELP.lead)).toBeTruthy();
  });

  it('is left out unless asked for, and words can stand in for the count with no rule under an empty header', () => {
    const { container } = render(<PhoneList title="Close to offer" count={0} countText="None right now" countLabel="Close to offer: 0">{null}</PhoneList>);
    expect(screen.queryByRole('button')).toBeNull();
    // The words take the count's face, as Needs a move's "12" does beside it.
    expect(screen.getByText('None right now').className).toContain('text-muted-foreground');
    expect(screen.queryByText('0')).toBeNull();
    expect(container.querySelector('ul')).toBeNull();
    expect(container.querySelector('.border-b')).toBeNull();
  });
});
