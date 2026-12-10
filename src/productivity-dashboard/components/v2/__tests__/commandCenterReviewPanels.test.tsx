/**
 * Command Center review fixes at the panel level: one header for every
 * panel, the funnel's honest labels, one target vocabulary, "What's here" as
 * links, the phone ordering of the Health tiles, the Where to start card.
 */
import React from 'react';
import fs from 'fs';
import path from 'path';
import { act, fireEvent, render, screen, renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PipelineFunnelV2 } from '../PipelineFunnelV2';
import { TeamCapacityPanelV2 } from '../TeamCapacityPanelV2';
import { HealthKPIsSection } from '../HealthKPIsSection';
import { ActionsPanelSection } from '../ActionsPanelSection';
import { COMMAND_CENTER_SECTIONS, commandCenterOnThisPage, healthLine } from '../commandCenterSections';
import { HelpDrawer } from '../../common/HelpDrawer';
import { WhereToStartCard, useWhereToStartPending, useWhereToStart } from '../WhereToStartCard';
import { StartsPanelV2 } from '../StartsPanelV2';
import { buildStarts } from '../../../services/startsService';
import { TARGET_STATE_LABEL, slowerThanTargetLine, targetStateOf } from '../targetVocabulary';
import { DEFAULT_PIPELINE_BENCHMARKS } from '../../../types/pipelineTypes';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import type { Candidate } from '../../../types/entities';
import { CandidateDisposition, CanonicalStage } from '../../../types/entities';

jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ canManageMembers: false }) }));
jest.mock('../../../hooks/useOrgStructure', () => ({ useOrgStructure: () => ({ version: null }) }));
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../../../services/userPreferencesService', () => ({
  readUserPreferences: jest.fn().mockResolvedValue({ ok: true, prefs: {} }),
  saveUserPreferences: jest.fn().mockResolvedValue(true),
}));
jest.mock('../../../hooks/useMetricConfidence', () => ({
  useMetricConfidence: () => new Map(),
  useMetricConfidenceCaveats: () => new Map(),
}));

const ORIGINAL_WIDTH = window.innerWidth;
const setViewport = (width: number) => { (window as unknown as { innerWidth: number }).innerWidth = width; };
afterEach(() => { setViewport(ORIGINAL_WIDTH); localStorage.clear(); });

const stage = (name: string, count: number, extra: Record<string, unknown> = {}) => ({
  name, count, explicitCount: count, avgDays: 3, conversionRate: 50, ...extra,
});

describe('target vocabulary', () => {
  it('names the four states once, and counts the stages that miss', () => {
    expect(TARGET_STATE_LABEL).toEqual({ meets: 'Meets target', near: 'Near target', behind: 'Behind', critical: 'Critical' });
    expect(targetStateOf('ahead')).toBe('meets');
    expect(targetStateOf('on-track')).toBe('near');
    expect(targetStateOf('no-data')).toBeNull();
    expect(slowerThanTargetLine(4, 2, 1)).toBe('2 of 4 stages slower than target (1 near target)');
    expect(slowerThanTargetLine(4, 2, 0)).toBe('2 of 4 stages slower than target');
    expect(slowerThanTargetLine(1, 0, 0)).toBe('0 of 1 stage slower than target');
  });
});

describe('PipelineFunnelV2', () => {
  beforeEach(() => localStorage.setItem('platovue.funnelScale', 'linear'));

  it('leads with the shared section header, and its legend uses the shared words', () => {
    render(<PipelineFunnelV2 stages={[stage('Applied', 100), stage('Screen', 50)]} benchmarks={DEFAULT_PIPELINE_BENCHMARKS} />);
    expect(screen.getByRole('heading', { name: 'Pipeline funnel' }).tagName).toBe('H2');
    expect(screen.getByRole('button', { name: 'About Pipeline funnel' })).toBeTruthy();
    expect(screen.getByText('Pass rate vs target:')).toBeTruthy();
    for (const word of ['Meets target', 'Near target', 'Behind', 'Critical']) expect(screen.getByText(word)).toBeTruthy();
    expect(screen.queryByText('Above')).toBeNull();
    expect(screen.queryByText('Below')).toBeNull();
  });

  it('calls the stay a median, shows a dash where none was measured, and shows a true 0', () => {
    render(<PipelineFunnelV2 stages={[stage('Applied', 100, { avgDays: 0 }), stage('Screen', 80, { avgDays: null }), stage('Onsite', 40, { avgDays: 6 }), stage('Hired', 10, { avgDays: null, conversionRate: 0 })]} />);
    expect(screen.getByText('0d median')).toBeTruthy();
    expect(screen.getByText('6d median')).toBeTruthy();
    expect(screen.queryByText(/d avg/)).toBeNull();
    // Screen has no measured stay: a dash, not a hidden line and not 0.
    const screenLabel = screen.getByText('Screen').closest('div')!;
    expect(screenLabel.textContent).toContain('—');
    // The last stage has no stay to measure: no line at all.
    expect(screen.getByText('Hired').closest('div')!.textContent).toBe('Hired');
  });

  it('shows a stage with no recorded entries muted, with no pass rate to grade', () => {
    render(<PipelineFunnelV2 stages={[stage('Applied', 100, { conversionRate: 90 }), stage('Onsite', 90, { explicitCount: 0, conversionRate: 100 }), stage('Offer', 90, { conversionRate: 40 }), stage('Hired', 36, { conversionRate: 0 })]} benchmarks={DEFAULT_PIPELINE_BENCHMARKS} />);
    expect(screen.getByText('inferred, no recorded entries')).toBeTruthy();
    const row = screen.getByText('Onsite').closest('.flex-wrap') as HTMLElement;
    expect(row.textContent).not.toContain('%');
    // The stage is still drawn and still opens its rows.
    expect(screen.getByRole('button', { name: 'View 90 candidates in Onsite' })).toBeTruthy();
  });

  it('names the Offer rate as accepted of decided offers, with pending and closed offers on one line under the bar', () => {
    const { rerender } = render(<PipelineFunnelV2 stages={[stage('Applied', 100), stage('Offer', 20, { conversionRate: 72, pendingCount: 5, closedCount: 3, decidedCount: 11, acceptedCount: 8, declinedCount: 3 }), stage('Hired', 14, { conversionRate: 0 })]} />);
    expect(screen.getByText('Accepted of 11 decided · 5 pending · 3 closed, no decision')).toBeTruthy();
    rerender(<PipelineFunnelV2 stages={[stage('Applied', 100), stage('Offer', 20, { conversionRate: 72, pendingCount: 0, closedCount: 0, decidedCount: 14 }), stage('Hired', 14, { conversionRate: 0 })]} />);
    expect(screen.getByText('Accepted of 14 decided')).toBeTruthy();
    expect(screen.queryByText(/pending/)).toBeNull();
    expect(screen.queryByText(/closed, no decision/)).toBeNull();
  });

  it('shows no Offer percentage when nothing was decided: unknown, never 0%', () => {
    render(<PipelineFunnelV2 stages={[stage('Applied', 100), stage('Offer', 20, { conversionRate: 0, pendingCount: 4, decidedCount: 0 }), stage('Hired', 2, { conversionRate: 0 })]} />);
    expect(screen.getByText('No decided offers · 4 pending')).toBeTruthy();
    expect(screen.queryByText('0%')).toBeNull();
  });
});

describe('TeamCapacityPanelV2 header', () => {
  const teams = [{ team: 'TA', totalCapacity: 80, usedCapacity: 40, utilization: 0.5, headcount: 2, openReqs: 6 }];
  it('carries the shared header: a ? help, and Capacity as the link-out named for its page', () => {
    const onViewAll = jest.fn();
    render(<DataMaskingProvider><TeamCapacityPanelV2 teams={teams} recruiters={[]} onViewAll={onViewAll} /></DataMaskingProvider>);
    expect(screen.getByRole('heading', { name: 'Team capacity' }).tagName).toBe('H2');
    expect(screen.getByRole('button', { name: 'Capacity info' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Capacity' }));
    expect(onViewAll).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Capacity planning')).toBeNull();
  });
});

describe('Actions', () => {
  it('names the circled check Mark done on hover as well as for a screen reader', () => {
    const action = { action_id: 'a1', title: 'Chase feedback', priority: 'P0', owner_type: 'RECRUITER', owner_name: null, req_id: 'R1', evidence: null } as never;
    render(<DataMaskingProvider><ActionsPanelSection openActions={[action]} actionCount={1} onViewAll={jest.fn()} onMarkDone={jest.fn()} onSelectAction={jest.fn()} /></DataMaskingProvider>);
    const done = screen.getByRole('button', { name: 'Mark "Chase feedback" as done' });
    expect(done.getAttribute('title')).toBe('Mark done');
  });
});

describe('Health tiles on a phone', () => {
  const kpis = [
    { id: 'ttf', label: 'Median time to fill (TTF)', value: '40d', status: 'good' as const },
    { id: 'days-open', label: 'Median days open', value: '20d', status: 'good' as const },
    { id: 'offers', label: 'Offers made', value: 4, status: 'neutral' as const },
    { id: 'accept-rate', label: 'Offer accept rate', value: '90%', status: 'good' as const },
    { id: 'stalled', label: 'Stalled reqs', value: 9, status: 'bad' as const },
    { id: 'hm-latency', label: 'HM latency', value: '4d', status: 'warn' as const },
  ];

  it('puts the graded problems first, so none sits behind Show all', () => {
    setViewport(390);
    render(<HealthKPIsSection kpiMetrics={kpis} onKpiClick={jest.fn()} onViewDetails={jest.fn()} />);
    const shown = screen.getAllByRole('button').map(b => b.getAttribute('aria-label') ?? b.textContent ?? '');
    const stalled = shown.findIndex(t => /Stalled reqs/.test(t));
    const latency = shown.findIndex(t => /HM latency/.test(t));
    const ttf = shown.findIndex(t => /time to fill/i.test(t));
    expect(stalled).toBeGreaterThan(-1);
    expect(latency).toBeGreaterThan(-1);
    expect(ttf).toBeGreaterThan(-1);
    expect(stalled).toBeLessThan(latency);
    expect(latency).toBeLessThan(ttf);
  });

  it('keeps the desktop order', () => {
    setViewport(1280);
    render(<HealthKPIsSection kpiMetrics={kpis} onKpiClick={jest.fn()} onViewDetails={jest.fn()} />);
    const shown = screen.getAllByRole('button').map(b => b.getAttribute('aria-label') ?? b.textContent ?? '');
    expect(shown.findIndex(t => /time to fill/i.test(t))).toBeLessThan(shown.findIndex(t => /Stalled reqs/.test(t)));
  });

  it('opens the Overview from a link named for the page', () => {
    const onViewDetails = jest.fn();
    render(<HealthKPIsSection kpiMetrics={kpis} onKpiClick={jest.fn()} onViewDetails={onViewDetails} />);
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    expect(onViewDetails).toHaveBeenCalledTimes(1);
  });
});

describe('Command Center "On this page"', () => {
  const help = (onClose = jest.fn(), omit: string[] = []) => (
    <MemoryRouter>
      <HelpDrawer isOpen onClose={onClose} title="Command Center" content={{ whatYouSee: 'W', howItWorks: 'H', whatToLookFor: [], watchOutFor: [], onThisPage: commandCenterOnThisPage(undefined, omit) }} />
    </MemoryRouter>
  );

  it('makes each section name a button that closes the drawer and scrolls to its section', () => {
    jest.useFakeTimers();
    const target = document.createElement('div');
    target.id = 'cc-section-health';
    target.scrollIntoView = jest.fn();
    document.body.appendChild(target);
    const onClose = jest.fn();
    render(help(onClose));
    fireEvent.click(screen.getByRole('button', { name: 'Health' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    jest.runAllTimers();
    expect(target.scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
    document.body.removeChild(target);
    jest.useRealTimers();
    // Every section has its own target.
    expect(new Set(COMMAND_CENTER_SECTIONS.map(s => s.targetId)).size).toBe(COMMAND_CENTER_SECTIONS.length);
  });

  it('writes the Health line from the tiles on screen, and puts Offers out right under Hires', () => {
    expect(healthLine(['ttf', 'days-open', 'offers', 'accept-rate', 'stalled', 'hm-latency'])).toBe('Time to fill, days open, offers, accept rate, stalled reqs and hiring manager latency, with their targets.');
    expect(healthLine(['ttf', 'pipeline-ratio'])).toBe('Time to fill and pipeline ratio, with their targets.');
    expect(commandCenterOnThisPage(['ttf', 'pipeline-ratio']).find(s => s.name === 'Health')!.line).toBe('Time to fill and pipeline ratio, with their targets.');
    expect(COMMAND_CENTER_SECTIONS.slice(0, 2).map(s => s.name)).toEqual(['Hires', 'Offers out']);
    expect(COMMAND_CENTER_SECTIONS.find(s => s.name === 'Outlook')!.line).toMatch(/^Hiring runway:.*Top of funnel/);
  });

  it('leaves out a section this reader does not have', () => {
    render(help(jest.fn(), ['Team capacity']));
    expect(screen.queryByRole('button', { name: 'Team capacity' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Pipeline funnel' })).toBeTruthy();
  });
});

describe('WhereToStartCard', () => {
  it('is dismissed by using any of its links, each with its own question under it', () => {
    const onGo = jest.fn();
    const onDismiss = jest.fn();
    render(<WhereToStartCard onGo={onGo} onOpenFinder={jest.fn()} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    expect(onGo).toHaveBeenCalledWith({ kind: 'page', id: 'overview' });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    // The question sits under its own link, not joined onto its neighbour's.
    const li = screen.getByText('TA leader').closest('li')!;
    expect(li.querySelectorAll('button')).toHaveLength(2);
    li.querySelectorAll('button').forEach(button => {
      expect(button.parentElement!.querySelector('.text-xs')).toBeTruthy();
    });
  });

  it('shows the finder shortcut for the platform, at md and up only', () => {
    const platform = jest.spyOn(window.navigator, 'platform', 'get').mockReturnValue('Win32');
    const agent = jest.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0)');
    const onDismiss = jest.fn();
    const onOpenFinder = jest.fn();
    render(<WhereToStartCard onGo={jest.fn()} onOpenFinder={onOpenFinder} onDismiss={onDismiss} />);
    const finder = screen.getByRole('button', { name: /Find any page/ });
    expect(finder.textContent).toContain('Ctrl+K');
    expect(finder.textContent).not.toContain('⌘K');
    expect(finder.querySelector('span')!.className).toContain('hidden md:inline');
    fireEvent.click(finder);
    expect(onOpenFinder).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    platform.mockRestore();
    agent.mockRestore();
  });

  it('collapses to one line on a phone and opens on tap', () => {
    setViewport(390);
    render(<WhereToStartCard onGo={jest.fn()} onOpenFinder={jest.fn()} onDismiss={jest.fn()} />);
    expect(screen.queryByText('TA leader')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'New here? Pick your role' }));
    expect(screen.getByText('TA leader')).toBeTruthy();
  });
});

describe('useWhereToStartPending', () => {
  it('is true while the card is due and false once it is dismissed', () => {
    const prefs = require('../../../services/userPreferencesService');
    prefs.readUserPreferences.mockResolvedValue({ ok: true, prefs: {} });
    localStorage.setItem('platovue_where_to_start:u-1:org-a', 'pending');
    const pending = renderHook(() => useWhereToStartPending('u-1', 'org-a'));
    const card = renderHook(() => useWhereToStart('u-1', 'org-a', false, true));
    expect(pending.result.current).toBe(true);
    act(() => card.result.current.dismiss());
    expect(pending.result.current).toBe(false);
    expect(renderHook(() => useWhereToStartPending('u-2', 'org-a')).result.current).toBe(false);
  });
});

describe('StartsPanelV2 splits the hires in range', () => {
  const at = (y: number, m: number, d: number) => new Date(y, m - 1, d);
  const hire = (id: string, hiredOn: Date, start: Date | null) => ({
    candidate_id: id, req_id: 'REQ-1', name: null, source: 'Referral', applied_at: at(2026, 7, 1), first_contacted_at: null,
    current_stage: CanonicalStage.HIRED, current_stage_entered_at: hiredOn, disposition: CandidateDisposition.Hired, is_hire: true,
    hired_at: hiredOn, offer_accepted_at: hiredOn, planned_start_at: start, rejected_at: null, withdrawn_at: null, offer_extended_at: null,
  }) as unknown as Candidate;
  const today = new Date(2026, 9, 7, 9);
  const range = { startDate: at(2026, 8, 1), endDate: new Date(2026, 9, 7, 23) };
  const candidates = [
    hire('a', at(2026, 9, 1), at(2026, 9, 14)),
    hire('b', at(2026, 9, 2), at(2026, 10, 20)),
    hire('c', at(2026, 9, 3), at(2026, 11, 2)),
    hire('d', at(2026, 9, 4), null),
  ];

  it('says how many of the hires have started, start later or have no start date, and the parts add up', () => {
    const starts = buildStarts({ candidates, dateRange: range, today });
    render(<StartsPanelV2 starts={starts} candidates={candidates} requisitions={[]} users={[]} basis="accepted" dateRange={range} hiredIds={candidates.map(c => c.candidate_id)} />);
    expect(screen.getByTestId('starts-hire-split').textContent).toBe('Of the 4 hired in range (the Hires total): 1 has started, 2 start later, 1 has no start date recorded.');
  });

  it('names a hire whose row is not loaded rather than dropping it', () => {
    const starts = buildStarts({ candidates, dateRange: range, today });
    render(<StartsPanelV2 starts={starts} candidates={candidates} requisitions={[]} users={[]} basis="accepted" dateRange={range} hiredIds={[...candidates.map(c => c.candidate_id), 'ghost']} />);
    expect(screen.getByTestId('starts-hire-split').textContent).toContain('1 not in the loaded rows');
  });

  it('is shown under the shared header, and not at all without the hires', () => {
    const starts = buildStarts({ candidates, dateRange: range, today });
    render(<StartsPanelV2 starts={starts} candidates={candidates} requisitions={[]} users={[]} basis="accepted" dateRange={range} />);
    expect(screen.getByRole('heading', { name: 'Starts' }).tagName).toBe('H2');
    expect(screen.queryByTestId('starts-hire-split')).toBeNull();
  });
});

describe('CommandCenterV2 wiring', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'CommandCenterV2.tsx'), 'utf8');

  it('asks the page question, and shows no evidence banner (the tiles carry their own cue)', () => {
    expect(source).toContain('question="What needs attention this week, and is hiring on pace?"');
    expect(source).not.toContain('CommandCenterEvidenceTip');
  });

  it('keeps Actions folded on a phone with the urgent count on its line, and folds Bottlenecks & risks', () => {
    // Owner move 2026-10-31: the answer's "N urgent actions" is the way in from the top.
    expect(source).not.toContain('defaultOpenMobile={p0Count > 0}');
    expect(source).toMatch(/summary=\{p0Count > 0 \? `\$\{actionCount\} open · \$\{p0Count\} urgent` : `\$\{actionCount\} open`\}/);
    expect(source).toMatch(/<MobileSection id="cc-bottlenecks-fold" title="Bottlenecks & risks"/);
    // The answer's link opens the fold, then scrolls to an id that sits outside it.
    expect(source).toContain('<div id="cc-bottlenecks" className="min-w-0');
    expect(source).toContain("revealSection('cc-bottlenecks', 'cc-bottlenecks-fold')");
    expect(source).toContain("revealSection('cc-runway', 'cc-forecast')");
  });

  it('drops the desktop Outlook micro-label so Forecast and Hiring runway are peers', () => {
    expect(source).not.toContain('desktopHeader');
  });
});
