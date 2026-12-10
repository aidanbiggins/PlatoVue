// The Velocity, Bottlenecks and Source mix help drawers describe what their
// pages show. The old copy promised trend charts, process-change comparisons
// and cost per hire, none of which is on the page, and the Bottlenecks help
// never said where the targets come from or what the blocked state means.

import { BOTTLENECK_STAGES_HELP, SLA_BREACH_SUMMARY_HELP } from '../bottlenecks/bottlenecksHelpContent';
import { VELOCITY_PAGE_HELP, BOTTLENECKS_PAGE_HELP, SOURCE_MIX_PAGE_HELP, HM_FRICTION_PAGE_HELP, HIRING_MANAGERS_PAGE_HELP, RECRUITER_PANEL_HELP, recruiterPageHelp, CAPACITY_PAGE_HELP, SCENARIOS_PAGE_HELP } from '../../../help/pageHelp';
import { SLA_THRESHOLDS } from '../../../types/slaTypes';
import type { HelpContent } from '../../common/HelpDrawer';
import { DEFAULT_HM_RULES } from '../../../config/hmRules';
import { HM_LATENCY_BANDS, TIME_TAX_BANDS } from '../hm-friction/hmFrictionBands';
import { getWorkloadStatus } from '../../../types/workloadTypes';

const text = (help: HelpContent) => [help.whatYouSee, help.howItWorks, ...help.whatToLookFor, ...help.watchOutFor].join(' ');

describe('Velocity help', () => {
  it('names the sections on the page and nothing the page does not show', () => {
    const copy = text(VELOCITY_PAGE_HELP);
    for (const section of ['Median time to fill', 'Fill rate', 'Decay start', 'Candidate decay', 'Requisition decay', 'Fast vs slow', 'Workload vs hiring speed']) {
      expect(copy).toContain(section);
    }
    expect(copy).toContain('fastest 25%');
    // The accept rate lives on Offers and Pipeline health on Overview; the page says so rather than describe them.
    expect(copy).toContain('The offer accept rate lives on the Offers page, and Pipeline health on Overview.');
    expect(copy).not.toContain('Four tiles');
    expect(copy).not.toMatch(/trends? in velocity|process changes|bottlenecks\)/i);
  });
});

describe('Bottlenecks help', () => {
  it('says where the targets are set and what the blocked state means', () => {
    const copy = text(BOTTLENECKS_PAGE_HELP);
    expect(copy).toContain('Settings, Response targets');
    expect(copy).toContain('cannot track SLAs yet');
    expect(copy).toContain(`under ${SLA_THRESHOLDS.MIN_COVERAGE_PERCENT}%`);
    expect(copy).toMatch(/owner/);
  });

  it('quotes the live severity cuts and the leaderboard floor', () => {
    const stages = text(BOTTLENECK_STAGES_HELP);
    expect(stages).toContain('50% or more');
    expect(stages).toContain('25% to 49%');
    expect(stages).not.toMatch(/40%\+|20-40%/);
    expect(stages).toContain(`${SLA_THRESHOLDS.MIN_CANDIDATES_PER_STAGE} or more timed stays`);
    expect(stages).toContain('top five');
    expect(stages).not.toMatch(/no response target are not ranked/);
    expect(stages).not.toMatch(/manageable/);
    expect(text(SLA_BREACH_SUMMARY_HELP)).toContain(`${['zero', 'one', 'two', 'three'][SLA_THRESHOLDS.MIN_BREACHES_FOR_LEADERBOARD]} or more breaches`);
  });
});

describe('Source mix help', () => {
  it('explains grouping, the benchmark average and the badges, and never promises cost', () => {
    const copy = text(SOURCE_MIX_PAGE_HELP);
    expect(copy).toContain('Group by Channel');
    expect(copy).toContain('benchmark average');
    expect(copy).toContain('over 50% more candidates per hire');
    expect(copy).toContain('over 25% fewer candidates per hire');
    expect(copy).toContain('under 70%');
    expect(copy).not.toMatch(/cost per|recruiting spend|spend/i);
  });
});

// guidance-03 (wave 2): the remaining pre-rebuild drawers, written from the pages.

describe('HM friction help', () => {
  it('names the panels and the bands the page colours with, and no correlation it does not show', () => {
    const copy = text(HM_FRICTION_PAGE_HELP);
    for (const panel of ['hiring cycle breakdown', 'candidate decay curve', 'stage latency heatmap', 'time tax', 'median wait', 'fast HMs']) expect(copy).toContain(panel);
    expect(copy).toContain('over 30% (red) or over 15% (amber)');
    expect(copy).not.toMatch(/correlation|withdrawals|Feedback wait consistently over 3 days/i);
  });

  it('reads its bands from the constants the page colours with (guidance-03-bands)', () => {
    const copy = text(HM_FRICTION_PAGE_HELP);
    // The bands as they stand today; a change to either must reach the help through the constant.
    expect(TIME_TAX_BANDS).toEqual({ red: 30, amber: 15 });
    expect(HM_LATENCY_BANDS).toEqual({ feedback: { fast: 24, slow: 48 }, decision: { fast: 48, slow: 72 } });
    expect(copy).toContain(`over ${TIME_TAX_BANDS.red}% (red) or over ${TIME_TAX_BANDS.amber}% (amber)`);
    expect(copy).toContain(`feedback slower than ${HM_LATENCY_BANDS.feedback.slow} hours or a decision slower than ${HM_LATENCY_BANDS.decision.slow} hours`);
  });
});

describe('Hiring managers help', () => {
  it('names the three views and the due days the pending count uses', () => {
    const copy = text(HIRING_MANAGERS_PAGE_HELP);
    for (const view of ['Overview', 'Req scorecard', 'Pending actions']) expect(copy).toContain(view);
    expect(copy).toContain(`${DEFAULT_HM_RULES.feedbackDueDays} days after an interview`);
    expect(copy).not.toMatch(/accountability dashboard|data refresh|req types/i);
  });
});

describe('Recruiter help', () => {
  it('names the tiles and states the stalled band the tile counts with', () => {
    const copy = text(recruiterPageHelp(14));
    for (const tile of ['hires', 'weighted hires', 'offer accept rate', 'stalled reqs', 'screen yield', 'weighted output per req']) expect(copy.toLowerCase()).toContain(tile);
    expect(copy).toContain('14–29 days; 30+ is a zombie');
    expect(copy).not.toMatch(/coaching opportunities|Transfer reqs|backfills/i);
  });

  it('says how Req aging counts, the sentence its panel ? shows', () => {
    expect(text(recruiterPageHelp(14))).toContain(RECRUITER_PANEL_HELP.reqAging);
    expect(RECRUITER_PANEL_HELP.reqAging).toContain('as of today, whatever the date range');
  });
});

describe('Capacity and Scenarios help', () => {
  it('lists only what the pages show', () => {
    const capacity = text(CAPACITY_PAGE_HELP);
    for (const panel of ['Team workload', 'Rebalance suggestions', 'Recruiter workload']) expect(capacity).toContain(panel);
    expect(capacity).not.toMatch(/experience level|exact science|Upcoming hiring/i);
    const scenarios = text(SCENARIOS_PAGE_HELP);
    for (const part of ['verdict', 'action plan', 'confidence']) expect(scenarios.toLowerCase()).toContain(part);
    expect(scenarios).not.toMatch(/Mitigation options|Dependencies -/);
  });

  it('states the utilization bands getWorkloadStatus uses (guidance-03-bands)', () => {
    const capacity = text(CAPACITY_PAGE_HELP);
    // "Over 120% is Critical, over 100% Overloaded, 80–100% Balanced, 50–80% Available, under 50% Has room".
    expect(capacity).toContain('Over 120% is Critical, over 100% Overloaded, 80–100% Balanced, 50–80% Available, and under 50% Has room');
    expect(capacity).toContain('over 100% (Overloaded) or over 120% (Critical)');
    expect(capacity).toContain('under 80% (Available or Has room)');
    expect(getWorkloadStatus(1.21)).toBe('critical');
    expect(getWorkloadStatus(1.2)).toBe('overloaded');
    expect(getWorkloadStatus(1.01)).toBe('overloaded');
    expect(getWorkloadStatus(1.0)).toBe('balanced');
    expect(getWorkloadStatus(0.81)).toBe('balanced');
    expect(getWorkloadStatus(0.8)).not.toBe('balanced');
    expect(getWorkloadStatus(0.51)).toBe('available');
    expect(getWorkloadStatus(0.5)).toBe('underutilized');
  });
});
