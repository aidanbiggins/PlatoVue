/**
 * HiringRunwayV2 says only what the runway service measured: the verdict
 * sentence, the four inputs, the recruiter rows, and the full chain behind
 * "Show your work". Nothing rendered here is computed in the component.
 */
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { recruiterPath } from '../../../routes/entityPaths';
import { HiringRunwayV2, runwayVerdictShort, unmeasuredStepLabels } from '../HiringRunwayV2';
import { computeHiringRunway, type HiringRunway } from '../../../services/hiringRunwayService';
import { CanonicalStage, RequisitionStatus, type Requisition } from '../../../types';
import { DEFAULT_CONFIG } from '../../../types/config';

jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (v: string) => v }),
}));

// The tiles index the store to turn counted ids into rows; the store here
// holds the two candidates the fixture names.
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: {
      dataStore: {
        candidates: [
          { candidate_id: 'C-1', req_id: 'REQ-1', current_stage: 'ONSITE', current_stage_entered_at: new Date('2026-09-01'), hired_at: null },
          { candidate_id: 'C-2', req_id: 'REQ-1', current_stage: 'HM_SCREEN', current_stage_entered_at: new Date('2026-07-01'), hired_at: null },
        ],
        requisitions: [{ req_id: 'REQ-1', req_number: 'R-1', req_title: 'Engineer', recruiter_id: 'REC-1', hiring_manager_id: 'HM-1' }],
        users: [{ user_id: 'REC-1', name: 'Rec One' }, { user_id: 'HM-1', name: 'HM One' }],
      },
    },
  }),
}));

const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({
  useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }),
}));

// A laptop unless a test says phone (below 768px).
let mockPhone = false;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone, default: () => mockPhone }));
afterEach(() => { mockPhone = false; });

const NOW = new Date('2026-09-09T15:00:00Z');

function runway(overrides: Partial<HiringRunway['projection']> = {}, extra: Partial<HiringRunway> = {}): HiringRunway {
  return {
    asOf: NOW,
    demand: { openReqs: 12, openings: 20, fromOpeningRecords: 20, fromOpeningsCount: 0, assumedOnePerReq: 0, unassignedOpenings: 0, openReqIds: ['REQ-1'], openReqCandidateIds: ['C-1', 'C-2'], reqsWithoutPipelineIds: [], openingsWithoutPipeline: 0 },
    supply: { available: true, screensPerWeek: 12, weeklyCounts: [10, 12, 14], windowWeeks: 3, windowStart: new Date('2026-08-16'), windowEnd: new Date('2026-09-06'), screens: [{ candidateId: 'C-1', at: new Date('2026-08-20') }] },
    yield: {
      cohortStart: new Date('2026-01-01'), cohortEnd: new Date('2026-07-01'), cohortScreens: 40, cohortCandidates: 40, cohortHires: 4, screensPerHire: 10,
      cohortScreened: [], cohortHireIds: [],
      reach: [
        { stage: CanonicalStage.SCREEN, reached: 40, hired: 4, hireRate: 0.1 },
        { stage: CanonicalStage.HM_SCREEN, reached: 12, hired: 4, hireRate: 1 / 3 },
        { stage: CanonicalStage.ONSITE, reached: 4, hired: 4, hireRate: 1 },
        { stage: CanonicalStage.FINAL, reached: 0, hired: 0, hireRate: null },
        { stage: CanonicalStage.OFFER, reached: 0, hired: 0, hireRate: null },
      ],
      flowScreens: 90, flowHires: 8, flowScreensPerHire: 11.25,
    },
    lag: { medianDays: 35, sample: 4, hiresInWindow: 5, hiresWithScreen: 4, hiresWithoutScreen: 1, hiresWithScreenIds: [], hiresWithoutScreenIds: [] },
    inFlight: { candidates: 36, candidateIds: ['C-1'], abandonedCandidateIds: ['C-2'], abandonedExcluded: 12, unknownAge: 0, byStage: [], expectedHires: 3.6, refs: [], stageToHireMedianDays: {}, stageToHireSamples: {} },
    projection: {
      horizonWeeks: 8, lagWeeks: 5, producingWeeks: 3, hiresFromNewScreens: 3.6, hiresInFlight: 3.6, hiresInFlightBeyond: 0, inFlightWithinIds: ['C-1'], inFlightBeyondIds: [], inFlightUntimed: 0, hiresWithoutScreens: 0.3, noScreenHiresPerWeek: 0.04, expectedHires: 7.5,
      demand: 20, gap: 12.5, coverage: 0.375, requiredScreensPerWeek: 54.67, additionalScreensPerWeek: 42.67,
      headroomScreensPerWeek: 50, fitsInHeadroom: true, weeksToClearAtPace: 18.67,
      ...overrides,
    },
    recruiters: [
      { recruiterId: 'REC-1', recruiterName: 'Rec One', openings: 14, screensPerWeek: 7, expectedInFlight: 2.4, headroomScreens: 30, openReqCandidateIds: ['C-1', 'C-2'], inFlightCandidateIds: ['C-1'], screens: [{ candidateId: 'C-1', at: new Date('2026-08-20') }] },
      { recruiterId: 'REC-2', recruiterName: 'Rec Two', openings: 6, screensPerWeek: 5, expectedInFlight: 1.2, headroomScreens: null, openReqCandidateIds: [], inFlightCandidateIds: [], screens: [] },
    ],
    steps: [
      { label: 'Openings to fill', formula: '20 from opening records + 0 + 0', value: 20, source: 'observed' },
      { label: 'Screens per week', formula: 'median of [10, 12, 14] over 3 full weeks', value: 12, source: 'observed', sourceDetail: 'Completed screens' },
    ],
    caveats: ['In-flight candidates are counted in full.'],
    ...extra,
  };
}

const noop = () => {};

describe('HiringRunwayV2', () => {
  beforeEach(() => mockOpenEvidence.mockClear());

  it('every tile opens the rows the service counted, dated by what put them there', () => {
    render(<HiringRunwayV2 runway={runway()} horizonWeeks={8} onHorizonChange={noop} />);
    fireEvent.click(screen.getByRole('button', { name: /^In flight:/ }));
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    const req = mockOpenEvidence.mock.calls[0][0];
    expect(req.title).toBe('In flight');
    expect(req.sections.map((s: { label: string; rows: unknown[] }) => [s.label, s.rows.length])).toEqual([
      ['Due inside 8 weeks', 1],
      ['Left out: parked 30+ days in stage', 1],
    ]);
    expect(req.sections[0].rows[0]).toMatchObject({ candidateId: 'C-1', reqNumber: 'R-1', recruiterName: 'Rec One', at: new Date('2026-09-01') });
    expect(req.sections[0].dateHeader).toBe('In stage since');

    fireEvent.click(screen.getByRole('button', { name: /^Screening pace:/ }));
    const pace = mockOpenEvidence.mock.calls[1][0];
    expect(pace.sections[0].dateHeader).toBe('Screened on');
    expect(pace.sections[0].rows).toHaveLength(1);
    expect(pace.sections[0].rows[0]).toMatchObject({ candidateId: 'C-1', currentStage: 'SCREEN', at: new Date('2026-08-20') });
  });

  it('says the team is short, by how much, and what closes it', () => {
    render(<HiringRunwayV2 runway={runway()} horizonWeeks={8} onHorizonChange={noop} />);
    expect(screen.getByText('Short')).toBeTruthy();
    const headline = screen.getByTestId('runway-headline').textContent!;
    expect(headline).toContain('12 screens a week');
    expect(headline).toContain('about 7 hires');
    expect(headline).toContain('20 openings');
    expect(headline).toContain('13 short');
    expect(screen.getByText(/0.3 with no screen on record/)).toBeTruthy();
    expect(screen.getByText(/36 live candidates past the screen · 12 parked left out/)).toBeTruthy();
    expect(screen.getByText(/needs 55 screens a week — 43 more than today/)).toBeTruthy();
    expect(screen.getByText(/By the capacity model the team has room for 50 screens a week\./)).toBeTruthy();
  });

  it('says on track when expected hires cover every opening', () => {
    render(<HiringRunwayV2 runway={runway({ expectedHires: 24, gap: 0, coverage: 1.2 })} horizonWeeks={8} onHorizonChange={noop} />);
    expect(screen.getByText('On track')).toBeTruthy();
    expect(screen.getByTestId('runway-headline').textContent).toContain('enough for all 20 openings');
  });

  it('does not project when the service could not, and shows the reason', () => {
    const r = runway({ expectedHires: null, gap: null, coverage: null, hiresFromNewScreens: null, hiresInFlight: null, hiresWithoutScreens: 0, requiredScreensPerWeek: null, additionalScreensPerWeek: null },
      { caveats: ['No hire in the last 180 days has a screen on record before it, so screen-to-hire lag and screens per hire cannot be measured.'] });
    render(<HiringRunwayV2 runway={r} horizonWeeks={8} onHorizonChange={noop} />);
    const line = screen.getByTestId('runway-not-measurable');
    expect(line.textContent).toContain('Hiring runway · not measurable: no hire in the last 180 days has a screen on record');
    expect(screen.getByText(/cannot be measured/)).toBeTruthy();
    expect(screen.queryByRole('img', { name: /expected hires against/ })).toBeNull();
  });

  it('names the missing screens in the compact state, as a record gap and not as "no screens were held"', () => {
    const r = runway(
      { expectedHires: null, gap: null, coverage: null, hiresFromNewScreens: null, hiresInFlight: null, hiresWithoutScreens: 0, requiredScreensPerWeek: null, additionalScreensPerWeek: null },
      { supply: { available: false, screensPerWeek: null, weeklyCounts: [0, 0, 0], windowWeeks: 3, windowStart: new Date('2026-08-16'), windowEnd: new Date('2026-09-06'), screens: [] } },
    );
    render(<HiringRunwayV2 runway={r} horizonWeeks={8} onHorizonChange={noop} onViewCapacity={noop} />);
    expect(screen.getByTestId('runway-not-measurable').textContent).toContain('Hiring runway · not measurable: no held screen interviews recorded in the last 3 weeks');
    expect(screen.queryByText(/No screens were held/)).toBeNull();
  });

  it('folds the inputs and the recruiter table behind one line when it cannot project, and keeps Show your work', () => {
    const r = runway(
      { expectedHires: null, gap: null, coverage: null, hiresFromNewScreens: null, hiresInFlight: null, hiresWithoutScreens: 0, requiredScreensPerWeek: null, additionalScreensPerWeek: null },
      {
        caveats: ['No hire in the last 180 days has a screen on record before it.'],
        lag: { medianDays: null, sample: 0, hiresInWindow: 0, hiresWithScreen: 0, hiresWithoutScreen: 0, hiresWithScreenIds: [], hiresWithoutScreenIds: [] },
      },
    );
    render(<HiringRunwayV2 runway={r} horizonWeeks={8} onHorizonChange={noop} onViewCapacity={noop} />);
    // One quiet line and Show your work stay; the horizon picker means nothing
    // without a pace, and the dashes fold.
    expect(screen.getByTestId('runway-not-measurable').textContent).toContain('not measurable');
    expect(screen.getByRole('button', { name: /show your work/i })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Horizon' })).toBeNull();
    expect(screen.queryByText('Screening pace')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();

    const fold = screen.getByRole('button', { name: 'Inputs and recruiters · not measurable yet' });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    // The Capacity link-out belongs to the Team capacity panel: no second one here.
    expect(screen.queryByRole('button', { name: /^capacity$/i })).toBeNull();
    fireEvent.click(fold);
    expect(screen.getByText('Screening pace')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^capacity$/i })).toBeNull();
    // The Openings column is still there when the table opens.
    expect(screen.getByRole('columnheader', { name: /openings/i })).toBeTruthy();
    expect(screen.getByText('Rec One')).toBeTruthy();
  });

  it('keeps the inputs and the table in the open when the runway projects', () => {
    render(<HiringRunwayV2 runway={runway()} horizonWeeks={8} onHorizonChange={noop} onViewCapacity={noop} />);
    expect(screen.getByText('Screening pace')).toBeTruthy();
    expect(screen.getByRole('table')).toBeTruthy();
    // Named for its sidebar page, and the horizon picker is there.
    expect(screen.getAllByRole('button', { name: /^capacity$/i })).toHaveLength(1);
    expect(screen.getByRole('group', { name: 'Horizon' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /not measurable yet/ })).toBeNull();
  });

  it('Show your work prints a dash, not 0, for every input the card itself shows as "—"', () => {
    const r = runway(
      { expectedHires: null, gap: null, coverage: null, hiresFromNewScreens: null, hiresInFlight: null, hiresWithoutScreens: 0, requiredScreensPerWeek: null, additionalScreensPerWeek: null },
      {
        supply: { available: false, screensPerWeek: null, weeklyCounts: [0, 0, 0], windowWeeks: 3, windowStart: new Date('2026-08-16'), windowEnd: new Date('2026-09-06'), screens: [] },
        inFlight: { candidates: 56, candidateIds: [], abandonedCandidateIds: [], abandonedExcluded: 0, unknownAge: 0, byStage: [], expectedHires: null, refs: [], stageToHireMedianDays: {}, stageToHireSamples: {} },
        // The service writes 0 where it could not measure; the drawer must not repeat it.
        steps: [
          { label: 'Openings to fill', formula: '20 from opening records', value: 20, source: 'observed' },
          { label: 'Screens per week', formula: 'median of [0, 0, 0] over 3 full weeks', value: 0, source: 'observed' },
          { label: 'Hires already in flight', formula: 'no candidates past screen', value: 0, source: 'observed' },
          { label: 'Expected hires within horizon', formula: '? in flight + ? from new screens + 0 without a screen', value: 0, source: 'observed' },
          { label: 'Screens per week to close the gap', formula: 'not measurable', value: 0, source: 'observed' },
          { label: 'Hires with no screen on record', formula: '0 in 180 days ÷ 25.7 weeks × 8 weeks', value: 0, source: 'observed' },
        ],
      },
    );
    render(<HiringRunwayV2 runway={r} horizonWeeks={8} onHorizonChange={noop} />);
    fireEvent.click(screen.getByRole('button', { name: /show your work/i }));
    const rowValue = (label: string) => screen.getByText(label).parentElement!.querySelector('span:last-child')!.textContent;
    expect(rowValue('Openings to fill')).toBe('20');
    expect(rowValue('Screens per week')).toBe('—');
    expect(rowValue('Hires already in flight')).toBe('—');
    expect(rowValue('Expected hires within horizon')).toBe('—');
    expect(rowValue('Screens per week to close the gap')).toBe('—');
    // A measured zero stays a zero.
    expect(rowValue('Hires with no screen on record')).toBe('0');
    // And the In flight tile no longer claims an expectation from 56 live candidates.
    fireEvent.click(screen.getByRole('button', { name: 'Inputs and recruiters · not measurable yet' }));
    expect(screen.getByText(/Not measurable yet · 56 live candidates/)).toBeTruthy();
    expect(screen.queryByText(/^Expected from 56 live candidates/)).toBeNull();
  });

  it('keys the dashes on step labels the runway service really emits', () => {
    // A req with no screen and no hire behind it: nothing past the openings is
    // measurable. If the service renames a step, this fails instead of the
    // drawer silently printing its 0 again.
    const openReq = {
      req_id: 'REQ-1', req_title: 'Engineer', opened_at: new Date('2026-03-01'), closed_at: null,
      status: RequisitionStatus.Open, recruiter_id: 'REC-1', hiring_manager_id: 'HM-1',
      raw_data: { openings: [{ status: 'open' }] },
    } as unknown as Requisition;
    const r = computeHiringRunway({ requisitions: [openReq], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, horizonWeeks: 8, now: NOW });
    const unmeasured = unmeasuredStepLabels(r);
    const emitted = new Set(r.steps.map(s => s.label));
    expect(unmeasured.size).toBeGreaterThan(0);
    for (const label of unmeasured) expect(emitted).toContain(label);
  });

  it('shows the four inputs as measured and dashes what is not', () => {
    render(<HiringRunwayV2 runway={runway({}, { lag: { medianDays: null, sample: 0, hiresInWindow: 3, hiresWithScreen: 0, hiresWithoutScreen: 3 } })} horizonWeeks={8} onHorizonChange={noop} />);
    expect(screen.getByText('Screening pace')).toBeTruthy();
    expect(screen.getByText('10')).toBeTruthy();                       // screens per hire
    expect(screen.getByText(/40 screens → 4 hires · 11.3 counting the last 180 days/)).toBeTruthy();
    expect(screen.getByText(/0 of 3 recent hires had a screen/)).toBeTruthy();
  });

  it('lists recruiters with openings, pace, in-flight and headroom', () => {
    render(<HiringRunwayV2 runway={runway()} horizonWeeks={8} onHorizonChange={noop} />);
    expect(screen.getByText('Rec One')).toBeTruthy();
    expect(screen.getByText('+30')).toBeTruthy();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);           // Rec Two has no headroom figure
  });

  it('says who the By recruiter count is in the section help, not over the table', () => {
    render(<HiringRunwayV2 runway={runway()} horizonWeeks={8} onHorizonChange={noop} />);
    expect(screen.queryByText(/Own an open req, have candidates in flight/)).toBeNull();
    expect(screen.queryByText(/medians don't add up to the team pace/)).toBeNull();
    expect(screen.getByRole('button', { name: 'About the hiring runway' })).toBeTruthy();
  });

  it('truncates a long recruiter name in its cell and keeps the full name in a title', () => {
    render(<HiringRunwayV2 runway={runway()} horizonWeeks={8} onHorizonChange={noop} />);
    const name = screen.getByText('Rec One');
    expect(name.className).toContain('block');
    expect(name.className).toContain('truncate');
    expect(name.getAttribute('title')).toBe('Rec One');
  });

  it('a recruiter\'s name opens their page; the rest of the row still opens their candidates', () => {
    function Where() {
      const location = useLocation();
      return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
    }
    render(<MemoryRouter initialEntries={['/']}><HiringRunwayV2 runway={runway()} horizonWeeks={8} onHorizonChange={noop} /><Where /></MemoryRouter>);
    const row = within(screen.getByRole('table')).getAllByRole('row').find(r => r.textContent?.includes('Rec One'))!;
    fireEvent.click(within(row).getAllByRole('cell')[1]);
    expect(mockOpenEvidence.mock.calls.at(-1)![0].title).toBe('Rec One');
    const calls = mockOpenEvidence.mock.calls.length;
    fireEvent.click(within(row).getByRole('button', { name: 'Rec One' }));
    expect(screen.getByTestId('where').textContent).toBe(recruiterPath('REC-1'));
    expect(mockOpenEvidence.mock.calls.length).toBe(calls);
  });

  it('shows the recruiter table a page at a time, ties in numeric name order', () => {
    const base = runway().recruiters[1];
    const recruiters = Array.from({ length: 12 }, (_, i) => ({ ...base, recruiterId: `R-${i + 1}`, recruiterName: `Recruiter ${i + 1}`, openings: 1 }));
    render(<HiringRunwayV2 runway={runway({}, { recruiters })} horizonWeeks={8} onHorizonChange={noop} />);
    const table = screen.getByRole('table');
    const names = () => within(screen.getByRole('table')).getAllByRole('row').slice(1).map(r => r.querySelector('td')?.textContent);
    expect(within(table).getAllByRole('row')).toHaveLength(11);        // header + 10
    expect(names().slice(0, 3)).toEqual(['Recruiter 1', 'Recruiter 2', 'Recruiter 3']);
    expect(within(screen.getByText('By recruiter').parentElement!).getByText('12')).toBeTruthy(); // the count badge
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(names()).toEqual(['Recruiter 11', 'Recruiter 12']);
  });

  it('keeps the explanation behind a help control, not a paragraph', () => {
    render(<HiringRunwayV2 runway={runway()} horizonWeeks={8} onHorizonChange={noop} />);
    expect(screen.getByRole('button', { name: 'About the hiring runway' })).toBeTruthy();
    expect(screen.queryByText(/The Forecast above scores offers already out/)).toBeNull();
  });

  it('changes the horizon through the segmented control', () => {
    const onChange = jest.fn();
    render(<HiringRunwayV2 runway={runway()} horizonWeeks={8} onHorizonChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: '12 wk' }));
    expect(onChange).toHaveBeenCalledWith(12);
  });

  it('opens the full chain behind "Show your work"', () => {
    render(<HiringRunwayV2 runway={runway()} horizonWeeks={8} onHorizonChange={noop} />);
    fireEvent.click(screen.getByRole('button', { name: /show your work/i }));
    expect(screen.getByText('How it is computed')).toBeTruthy();
    expect(screen.getByText('median of [10, 12, 14] over 3 full weeks')).toBeTruthy();
    expect(screen.getByText('Reached HM Screen')).toBeTruthy();
    expect(screen.getByText('12 · 4 hired · 33%')).toBeTruthy();
    expect(screen.getByText('In-flight candidates are counted in full.')).toBeTruthy();
  });

  it('renders a placeholder with no runway', () => {
    render(<HiringRunwayV2 runway={null} horizonWeeks={8} onHorizonChange={noop} computing />);
    expect(screen.getByText('Measuring…')).toBeTruthy();
  });
});

describe('HiringRunwayV2 — timing and openings without pipeline', () => {
  it('says how many in-flight hires land after the horizon, and names openings nobody is working towards', () => {
    const r = runway({ hiresInFlightBeyond: 2.5, inFlightBeyondIds: ['C-9'] }, { demand: { openReqs: 12, openings: 20, fromOpeningRecords: 20, fromOpeningsCount: 0, assumedOnePerReq: 0, unassignedOpenings: 0, openReqIds: ['REQ-1', 'REQ-2'], openReqCandidateIds: ['C-1', 'C-2'], reqsWithoutPipelineIds: ['REQ-2'], openingsWithoutPipeline: 3 } });
    render(<HiringRunwayV2 runway={r} horizonWeeks={8} onHorizonChange={noop} />);
    expect(screen.getByText(/2.5 more in flight land after 8 weeks/)).toBeTruthy();
    const line = screen.getByRole('button', { name: /3 openings on 1 open req has nobody past the screen/ });
    fireEvent.click(line);
    const call = mockOpenEvidence.mock.calls.at(-1)![0];
    expect(call.title).toBe('Openings with nobody past the screen');
    expect(call.sections[0].shape).toBe('reqSummary');
    expect(call.sections[0].requisitions.map((q: { reqId: string }) => q.reqId)).toEqual(['REQ-2']);
  });

  it('opens in flight split by whether each candidate is due inside the horizon', () => {
    render(<HiringRunwayV2 runway={runway({ inFlightWithinIds: ['C-1'], inFlightBeyondIds: ['C-2'], hiresInFlightBeyond: 1 })} horizonWeeks={8} onHorizonChange={noop} />);
    fireEvent.click(screen.getByRole('button', { name: /^In flight:/ }));
    const call = mockOpenEvidence.mock.calls.at(-1)![0];
    expect(call.sections.map((s: { label: string }) => s.label)).toEqual(['Due inside 8 weeks', 'Past the screen, due after 8 weeks', 'Left out: parked 30+ days in stage']);
  });
});

describe('HiringRunwayV2 on a phone', () => {
  it('folds the recruiter list behind "By recruiter (N)" when the runway projects; its rows and Capacity link are inside', () => {
    mockPhone = true;
    const onCapacity = jest.fn();
    render(<HiringRunwayV2 runway={runway()} horizonWeeks={8} onHorizonChange={noop} onViewCapacity={onCapacity} />);
    // The verdict and its four inputs stay in the open.
    expect(screen.getByText('Screening pace')).toBeTruthy();
    const fold = screen.getByRole('button', { name: 'By recruiter (2)' });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Rec One')).toBeNull();
    expect(screen.queryByRole('button', { name: /^capacity$/i })).toBeNull();

    fireEvent.click(fold);
    // The summary names the list: no second "By recruiter" heading under it.
    expect(screen.queryByText('By recruiter')).toBeNull();
    // Each recruiter still opens their rows.
    fireEvent.click(screen.getByRole('button', { name: 'Rec One' }));
    expect(mockOpenEvidence.mock.calls.at(-1)![0].title).toBe('Rec One');
    // The Capacity link sits under the list, not in a bordered row of its own above it.
    const capacity = screen.getByRole('button', { name: /^capacity$/i });
    expect(screen.getByRole('button', { name: 'Rec Two' }).compareDocumentPosition(capacity) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(capacity.parentElement!.className).not.toContain('border-b');
    fireEvent.click(capacity);
    expect(onCapacity).toHaveBeenCalledTimes(1);
  });

  it('does not fold twice when the runway cannot project: the list keeps its heading inside the one fold', () => {
    mockPhone = true;
    const r = runway(
      { expectedHires: null, gap: null, coverage: null, hiresFromNewScreens: null, hiresInFlight: null, hiresWithoutScreens: 0, requiredScreensPerWeek: null, additionalScreensPerWeek: null },
      { caveats: ['No hire in the last 180 days has a screen on record before it.'] },
    );
    render(<HiringRunwayV2 runway={r} horizonWeeks={8} onHorizonChange={noop} onViewCapacity={noop} />);
    expect(screen.queryByRole('button', { name: /^By recruiter/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Inputs and recruiters · not measurable yet' }));
    expect(screen.getByText('By recruiter')).toBeTruthy();
    expect(screen.getByText('Rec One')).toBeTruthy();
  });
});

describe('runwayVerdictShort', () => {
  it('says the card\'s own gap and horizon, or on pace, and nothing when the card cannot project', () => {
    expect(runwayVerdictShort(runway())).toBe('13 short in 8 wk');
    expect(runwayVerdictShort(runway({ expectedHires: 24, gap: 0, coverage: 1.2 }))).toBe('on pace');
    expect(runwayVerdictShort(runway({ expectedHires: null, gap: null, coverage: null }))).toBeNull();
    expect(runwayVerdictShort(null)).toBeNull();
  });
});
