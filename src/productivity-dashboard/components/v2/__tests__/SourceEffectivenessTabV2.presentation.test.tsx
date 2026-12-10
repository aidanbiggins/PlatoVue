/**
 * Source Mix: one table, headline numbers as KPI tiles, and a lone mirage
 * said once.
 *
 * The screen used to carry two tables with the same rows (efficiency and
 * details), a "How to read this" card repeating the help, centred hero
 * headlines tinted in each source's chart colour, and a full-width Mirage
 * card for a single channel the table already flagged.
 */

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { SourceEffectivenessTabV2 } from '../SourceEffectivenessTabV2';
import type { SourceEffectivenessMetrics, SourceMetrics } from '../../../types';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters } from '../../../types/metrics';

jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children, className }: { children: React.ReactNode; className?: string }) => <div className={className}>{children}</div>,
}));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../evidence', () => ({ useEvidence: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');
const { useEvidence } = require('../evidence');

const stage = (name: string, entered: number, passed: number) => ({
  stage: name, entered, passed, passRate: entered > 0 ? passed / entered : null, enteredIds: [], passedIds: [],
});
const source = (name: string, candidates: number, hires: number): SourceMetrics => ({
  source: name,
  totalCandidates: candidates,
  hires,
  hireRate: candidates > 0 ? hires / candidates : null,
  offers: hires + 2,
  offerAcceptRate: 1,
  medianTimeToHire: 30,
  screenPassRate: 1,
  onsitePassRate: 0.8,
  funnel: [stage('Screen', candidates, candidates), stage('HM Screen', candidates, Math.round(candidates * 0.7)), stage('Onsite', 50, 40), stage('Offer', 60, 15), stage('Hired', hires, hires)],
  candidateIds: [], offerIds: [], hireIds: [],
});

// A synthetic source mix: a 6.9 candidates-per-hire average, "Other" at
// 10.4 (+51%, a mirage), and nothing 25% better than average.
const data: SourceEffectivenessMetrics = {
  bySource: [source('Agency', 126, 22), source('Inbound', 126, 20), source('Referral', 107, 18), source('Sourced', 113, 15), source('Other', 135, 13)],
  bestSource: { name: 'Agency', hireRate: 22 / 88, hires: 22, totalCandidates: 126 },
  worstSource: { name: 'Other', hireRate: 13 / 135, hires: 13, totalCandidates: 135 },
  totalCandidates: 607,
  totalHires: 88,
  sourceDistribution: [],
};

function renderTab(openEvidence = jest.fn()) {
  useDashboard.mockReturnValue({
    state: {
      isLoading: false,
      workerCCDone: true,
      dataStore: { requisitions: [], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: null },
      filters: {
        dateRange: { startDate: new Date('2026-06-01T00:00:00Z'), endDate: new Date('2026-09-01T00:00:00Z') },
        useWeighted: false,
        normalizeByLoad: false,
      } as MetricFilters,
    },
  });
  useEvidence.mockReturnValue({ openEvidence, closeEvidence: () => {} });
  render(<SourceEffectivenessTabV2 data={data} />);
  return openEvidence;
}

describe('SourceEffectivenessTabV2 presentation', () => {
  it('puts the headline numbers in KPI tiles that open their rows', () => {
    const openEvidence = renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'Top hiring source: Agency' }));
    expect(openEvidence).toHaveBeenCalledWith(expect.objectContaining({ title: 'Agency' }));
    // The share repeated the counts; the scope stays (Overview counts hires by hire date).
    expect(screen.getByText('22 of 88 hires · applicants in range')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lowest conversion: Other' })).toBeTruthy();
  });

  it('shows one source table with one export, and no "How to read this" card', () => {
    renderTab();
    expect(screen.getAllByRole('table')).toHaveLength(2); // the source table and the pass-through matrix
    expect(screen.getByRole('heading', { name: 'Source performance' })).toBeTruthy();
    expect(screen.queryByText('Source Efficiency Comparison')).toBeNull();
    expect(screen.queryByText('Source performance details')).toBeNull();
    expect(screen.queryByText('How to read this')).toBeNull();
    expect(screen.getAllByRole('button', { name: /Export CSV/ })).toHaveLength(1);
  });

  it('lets the table carry a lone mirage instead of a card saying it again', () => {
    renderTab();
    expect(screen.queryByRole('heading', { name: 'Mirage channels' })).toBeNull();
    const table = screen.getByRole('table', { name: /Source performance/ });
    const badge = within(table).getByText('Mirage');
    expect(badge.getAttribute('title')).toMatch(/over 50% more candidates per hire/);
  });

  it('prints a channel exactly at the benchmark average as a muted 0%, never a red +0%', () => {
    // Both channels need 10 candidates per hire, so the average is 10 and each sits on it.
    const atAverage: SourceEffectivenessMetrics = {
      ...data,
      bySource: [source('Agency', 100, 10), source('Referral', 50, 5)],
      bestSource: { name: 'Agency', hireRate: 0.1, hires: 10, totalCandidates: 100 },
      worstSource: { name: 'Referral', hireRate: 0.1, hires: 5, totalCandidates: 50 },
      totalCandidates: 150,
      totalHires: 15,
    };
    useDashboard.mockReturnValue({
      state: {
        isLoading: false,
        workerCCDone: true,
        dataStore: { requisitions: [], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: null },
        filters: { dateRange: { startDate: new Date('2026-06-01T00:00:00Z'), endDate: new Date('2026-09-01T00:00:00Z') }, useWeighted: false, normalizeByLoad: false } as MetricFilters,
      },
    });
    useEvidence.mockReturnValue({ openEvidence: jest.fn(), closeEvidence: () => {} });
    render(<SourceEffectivenessTabV2 data={atAverage} />);
    const table = screen.getByRole('table', { name: /Source performance/ });
    expect(within(table).queryByText('+0%')).toBeNull();
    const cells = within(table).getAllByText('0%');
    expect(cells).toHaveLength(2);
    for (const cell of cells) {
      expect(cell.className).toContain('text-muted-foreground');
      expect(cell.className).not.toContain('text-destructive');
    }
  });

  it('prints rates as plain numbers and tints only pass-through rates under 70%', () => {
    renderTab();
    const table = screen.getByRole('table', { name: /Source performance/ });
    // Offer accept rate is 100% on every row: plain text, not a status pill.
    expect(within(table).getAllByText('100%').every(el => el.tagName !== 'SPAN' || !el.className.includes('rounded'))).toBe(true);
    const matrix = screen.getByRole('table', { name: 'Funnel pass-through rates by source' });
    const screenCell = within(matrix).getByRole('button', { name: /^Agency, Screen:/ });
    expect(screenCell.className).not.toMatch(/bg-(warning|destructive)\//);
    const offerCell = within(matrix).getByRole('button', { name: /^Agency, Offer:/ });
    // A tint under 70%: /10 in light, /20 in dark where /10 barely shows (OD-54).
    expect(offerCell.className).toMatch(/bg-(warning|destructive)\/10 dark:bg-(warning|destructive)\/20/);
  });
});
