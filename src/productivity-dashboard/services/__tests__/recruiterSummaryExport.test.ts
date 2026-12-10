/**
 * The recruiter summary CSV: with the leaderboard's activity counts, its
 * Outreach, Screens and HM screens columns are the numbers the screen shows
 * (blank for unknown); without them, the legacy execution-volume columns.
 */

import { buildRecruiterSummaryCSV } from '../exportService';
import { CanonicalStage } from '../../types';
import type { RecruiterSummary } from '../../types/metrics';

const conversion = (fromStage: CanonicalStage, toStage: CanonicalStage) => ({ fromStage, toStage, entered: 0, converted: 0, rate: null });

const SUMMARY = {
  recruiterId: 'rec-1',
  recruiterName: 'Ada Lovelace',
  team: null,
  outcomes: { hires: 3, offersExtended: 4, offersAccepted: 3, offerAcceptanceRate: 0.75, timeToFillMedian: 40 },
  executionVolume: { outreachSent: 99, screensCompleted: 12, submittalsToHM: 7, interviewLoopsScheduled: 5, followUpVelocityMedian: null },
  funnelConversion: {
    screenToHmScreen: conversion(CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN),
    hmScreenToOnsite: conversion(CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE),
    onsiteToOffer: conversion(CanonicalStage.ONSITE, CanonicalStage.OFFER),
    offerToHired: conversion(CanonicalStage.OFFER, CanonicalStage.HIRED),
  },
  aging: { openReqCount: 6, agingBuckets: [], stalledReqs: { count: 1, threshold: 14, reqIds: [] } },
  weighted: { weightedHires: 3, weightedOffers: 4, offerMultiplier: 0.5, complexityScores: [] },
  timeAttribution: {
    recruiterControlledTime: { leadToFirstAction: null, screenToSubmittal: null },
    hmControlledTime: { feedbackLatency: null, decisionLatency: null },
    opsControlledTime: { offerApprovalLatency: null, available: false },
  },
  productivityIndex: 0.42,
  activeReqLoad: 6,
} as unknown as RecruiterSummary;

function table(csv: string): Record<string, string> {
  const [header, row] = csv.split('\n').map(line => line.split(','));
  return Object.fromEntries(header.map((h, i) => [h, row[i]]));
}

describe('buildRecruiterSummaryCSV', () => {
  it('writes the leaderboard activity numbers under the leaderboard names', () => {
    const counts: Record<string, number | null> = { outreach: null, screens: 2, hm_screens: 0 };
    const row = table(buildRecruiterSummaryCSV([SUMMARY], (_id, column) => counts[column]));
    expect(row['Outreach']).toBe('');
    expect(row['Screens']).toBe('2');
    expect(row['HM Screens']).toBe('0');
    expect(row['Outreach Sent']).toBeUndefined();
    expect(row['Screens Held']).toBeUndefined();
    expect(row['Submittals to HM']).toBeUndefined();
    expect(row['Interview Loops Scheduled']).toBe('5');
  });

  it('keeps the legacy columns when no activity counts are given', () => {
    const row = table(buildRecruiterSummaryCSV([SUMMARY]));
    expect(row['Outreach Sent']).toBe('99');
    expect(row['Screens Held']).toBe('12');
    expect(row['Submittals to HM']).toBe('7');
  });
});
