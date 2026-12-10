/**
 * The Recruiter page on a phone (below 768px): the header is the question,
 * the help and one ⋯ menu. The team view says nothing about scope; one
 * recruiter's view has Back at the top, as the other pages of one thing do,
 * and their name as the page's heading, above the view picker.
 */

import React from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';

import { RecruiterDetailTabV2 } from '../RecruiterDetailTabV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters, RecruiterSummary } from '../../../types/metrics';
import type { Requisition } from '../../../types/entities';
import { CanonicalStage, RequisitionStatus } from '../../../types/entities';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');
const WINDOW_START = new Date(NOW.getTime() - 60 * DAY);

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));

jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));

jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));

jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('../../../services', () => ({ exportReqListCSV: jest.fn() }));

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');
const { exportReqListCSV } = require('../../../services');

function makeReq(overrides: Partial<Requisition>): Requisition {
  return {
    req_id: 'R1',
    req_title: 'Process Engineer',
    function: 'Engineering',
    job_family: 'Software',
    level: 'L4',
    location_type: 'Onsite' as Requisition['location_type'],
    location_region: 'Americas',
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: WINDOW_START,
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'hm_1',
    recruiter_id: 'rec_1',
    business_unit: 'ALPHA',
    headcount_type: null,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

const conversion = (from: CanonicalStage, to: CanonicalStage) => ({ entered: 0, converted: 0, rate: null, fromStage: from, toStage: to });

function makeSummary(id: string, name: string): RecruiterSummary {
  return {
    recruiterId: id,
    recruiterName: name,
    team: null,
    outcomes: { hires: 1, offersExtended: 2, offersAccepted: 1, offerAcceptanceRate: 0.5, timeToFillMedian: null },
    executionVolume: { outreachSent: null, screensCompleted: 0, submittalsToHM: 0, interviewLoopsScheduled: 0, followUpVelocityMedian: null },
    funnelConversion: {
      screenToHmScreen: conversion(CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN),
      hmScreenToOnsite: conversion(CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE),
      onsiteToOffer: conversion(CanonicalStage.ONSITE, CanonicalStage.OFFER),
      offerToHired: conversion(CanonicalStage.OFFER, CanonicalStage.HIRED),
    },
    aging: { openReqCount: 1, agingBuckets: [], stalledReqs: { count: 0, threshold: 30, reqIds: [] } },
    weighted: { weightedHires: 0, weightedOffers: 0, offerMultiplier: 1, complexityScores: [] },
    timeAttribution: {
      recruiterControlledTime: { leadToFirstAction: null, screenToSubmittal: null },
      hmControlledTime: { feedbackLatency: null, decisionLatency: null },
      opsControlledTime: { offerApprovalLatency: null, available: false },
    },
    productivityIndex: 0,
    activeReqLoad: 1,
  } as RecruiterSummary;
}

const selectRecruiter = jest.fn();

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function renderPage(selectedRecruiterId: string | null = null) {
  useDashboard.mockReturnValue({
    selectRecruiter,
    state: {
      dataStore: { requisitions: [makeReq({ req_id: 'R1' }), makeReq({ req_id: 'R2', recruiter_id: 'rec_2' })], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: NOW },
      filters: { dateRange: { startDate: WINDOW_START, endDate: NOW }, useWeighted: false, normalizeByLoad: false } as MetricFilters,
      overview: { recruiterSummaries: [makeSummary('rec_1', 'Ada Recruiter'), makeSummary('rec_2', 'Ben Recruiter')], totalOfferAcceptanceRate: 0.5 },
      selectedRecruiterId,
      workerCCDone: true,
    },
  });
  return render(
    <MemoryRouter initialEntries={[selectedRecruiterId ? `/diagnose/recruiter/${selectedRecruiterId}` : '/diagnose/recruiter']}>
      <Routes><Route path="*" element={<><RecruiterDetailTabV2 /><Where /></>} /></Routes>
    </MemoryRouter>,
  );
}

const openMore = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

beforeEach(() => {
  exportReqListCSV.mockReset();
  selectRecruiter.mockReset();
});

describe('Requisitions on a phone', () => {
  it('names the default order once, in Sort by, and follows the direction button', () => {
    renderPage();
    expect(screen.queryByText('Open first, newest opened first')).toBeNull();
    const sort = screen.getByRole('combobox', { name: /Sort by/ });
    // Short enough to read whole in the picker at 360px.
    expect(sort.textContent).toContain('Open first, newest');
    expect(sort.textContent).not.toContain('newest opened');
    fireEvent.click(screen.getByRole('button', { name: 'Sort ascending' }));
    expect(screen.getByRole('combobox', { name: /Sort by/ }).textContent).toContain('Open first, oldest');
    // Still the default order, so there is nothing to reset.
    expect(screen.queryByRole('button', { name: 'Reset order' })).toBeNull();
  });
});

describe('Recruiter header on a phone', () => {
  it('says nothing about scope for the whole team, and keeps the export in ⋯, run inside the tap', () => {
    renderPage();
    expect(screen.queryByText('The whole team in your filters')).toBeNull();
    expect(screen.queryByRole('button', { name: /Export CSV/ })).toBeNull();
    const menu = openMore();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Export requisitions (CSV)' }));
    expect(exportReqListCSV).toHaveBeenCalledTimes(1);
  });

  it('puts Back at the top and the recruiter\'s name as the heading, above the view picker', () => {
    renderPage('rec_1');
    expect(screen.queryByText('One recruiter, in your filters')).toBeNull();
    // One way back, in words, top left: on a tab opened on the address it is the team.
    const backs = screen.getAllByRole('button', { name: 'All recruiters' });
    expect(backs).toHaveLength(1);
    const back = backs[0];
    expect(back.textContent).toContain('All recruiters');
    // The name is the page's heading on a phone (not screen-reader only), said once.
    const heading = screen.getByRole('heading', { name: 'Ada Recruiter' });
    expect(heading.className).not.toContain('max-md:sr-only');
    expect(heading.className).toContain('max-md:text-lg');
    expect(screen.getAllByText('Ada Recruiter')).toHaveLength(1);
    expect(back.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // ⋯ sits beside the name, not under a row of actions.
    expect(screen.getByRole('button', { name: 'More for this page' })).toBeTruthy();
    fireEvent.click(back);
    expect(selectRecruiter).toHaveBeenCalledWith(null);
    expect(screen.getByTestId('where').textContent).toBe('/diagnose/recruiter');
  });

  it('keeps the way back when the recruiter opened has nothing in the filters, and never shows the team instead', () => {
    // Nobody with this id has a requisition or outcome in the filters: the
    // page says so (once the metrics run has answered), never the team.
    renderPage('rec_gone');
    expect(screen.getByText('This recruiter has no requisitions or outcomes in your current filters and date range.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Hires:/ })).toBeNull();
    // The way back says where it goes, in words; no other recruiter's name.
    const back = screen.getByRole('button', { name: 'All recruiters' });
    expect(back.textContent).toContain('All recruiters');
    expect(screen.queryByText('Ada Recruiter')).toBeNull();
    fireEvent.click(back);
    expect(selectRecruiter).toHaveBeenCalledWith(null);
    expect(screen.getByTestId('where').textContent).toBe('/diagnose/recruiter');
  });

  it('draws no back control and no name line for the whole team with no recruiter picked', () => {
    renderPage();
    expect(screen.queryByRole('button', { name: 'All recruiters' })).toBeNull();
  });
});
