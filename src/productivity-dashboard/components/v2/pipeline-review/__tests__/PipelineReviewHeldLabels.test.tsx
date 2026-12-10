/**
 * The funnel report's screen, HM screen and onsite columns count interviews
 * held. A link shared before that stored stage entries under the same field
 * names: it must keep loading with the words it was made with, never be
 * relabelled "held". Version 2 payloads say held; unknown stays unknown.
 */
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { PipelineReviewReport, type PipelineReviewGroupView } from '../PipelineReviewReport';
import { STORED_REVIEW_DEFAULT_COLUMNS, type PipelineReviewWeek } from '../../../../services/pipelineReviewService';
import {
  PIPELINE_REVIEW_PAYLOAD_VERSION,
  pipelineReviewInterviewMeasure,
  revivePipelineReviewWeeks,
} from '../../../../services/reportShareService';
import { sanitizePipelineReviewSharePayload } from '../../../../../shared/reportSharePolicy';

// The report's open-roles tables pull the dashboard hook; these cases leave detail off.
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const week = (day: number, values: Partial<PipelineReviewWeek>): PipelineReviewWeek => ({
  weekStart: new Date(2026, 8, day), partial: false,
  applicants: 0, screens: 0, hmScreens: 0, panels: 0, offers: 0, hires: 0, offerDeclines: 0, withdrawals: 0,
  ...values,
});

const group = (weeks: PipelineReviewWeek[]): PipelineReviewGroupView => ({
  label: 'Northstar', leaders: [], pack: {} as PipelineReviewGroupView['pack'], openReqRows: [], people: {},
  weeks, roles: [],
});

const COLUMNS = ['screens', 'hmScreens', 'panels', 'hires'] as const;

describe('PipelineReviewReport — interview column words', () => {
  it('says held on a current report', () => {
    render(<PipelineReviewReport groups={[group([week(14, { screens: 9, hmScreens: 3, panels: 1 })])]} columns={[...COLUMNS]} detail={false} />);
    const table = screen.getByRole('table');
    expect(within(table).getByText('Recruiter screens held')).toBeTruthy();
    expect(within(table).getByText('HM screens held')).toBeTruthy();
    expect(within(table).getByText('Onsites held')).toBeTruthy();
    expect(screen.getByText(/count interviews held in the week/)).toBeTruthy();
  });

  it('keeps an old link\'s stage-entry words, never "held"', () => {
    render(<PipelineReviewReport groups={[group([week(14, { screens: 18, hmScreens: 3, panels: 1 })])]} columns={[...COLUMNS]} detail={false} interviews="entered" />);
    const table = screen.getByRole('table');
    expect(within(table).getByText('Recruiter screens')).toBeTruthy();
    expect(within(table).getByText('HM screens')).toBeTruthy();
    expect(within(table).getByText('Interviews')).toBeTruthy();
    expect(within(table).queryByText(/held/)).toBeNull();
    expect(screen.getByText(/count people entering that stage in the week/)).toBeTruthy();
  });

  it('shows unknown held counts as unknown, with the reason, never as 0', () => {
    render(<PipelineReviewReport groups={[group([week(14, { screens: null, hmScreens: null, panels: null, hires: 2 })])]} columns={[...COLUMNS]} detail={false} />);
    expect(screen.getByText('Recruiter screens held, HM screens held and onsites held are unknown: this data has no recruiter screen, HM screen or onsite interviews.')).toBeTruthy();
    // Three unknown columns, each in the week row and the total row.
    expect(within(screen.getByRole('table')).getAllByText('—').length).toBeGreaterThanOrEqual(6);
  });

  it('names only the unknown column when the data has interviews at the other stages', () => {
    render(<PipelineReviewReport groups={[group([week(14, { screens: null, hmScreens: 3, panels: 0, hires: 2 })])]} columns={[...COLUMNS]} detail={false} />);
    expect(screen.getByText('Recruiter screens held are unknown: this data has no recruiter screen interviews.')).toBeTruthy();
    expect(screen.queryByText(/HM screens held are unknown|onsites held are unknown/i)).toBeNull();
    // The screens column only, in the week, total and average rows.
    expect(within(screen.getByRole('table')).getAllByText('—')).toHaveLength(3);
  });

  it('dates weeks the way the rest of the app does, bands groups without status colour, and folds the counting rules', () => {
    const groups = [group([week(14, { hires: 1 })]), { ...group([week(14, { hires: 2 })]), label: 'Solar' }];
    const { container } = render(<PipelineReviewReport groups={groups} columns={[...COLUMNS]} detail={false} />);
    expect(within(screen.getByRole('table')).getByText('Sep 14')).toBeTruthy();
    // Group bands are position, not good / info / at risk.
    expect(container.innerHTML).not.toMatch(/bg-(success|info|warning)\//);
    const rules = screen.getByRole('button', { name: 'How these counts are made' });
    expect(rules.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('pipeline review share payloads', () => {
  const stored = (version: number) => ({
    version, kind: 'pipeline-review', orgName: 'Example Org', namesMasked: false, asOf: '2026-09-23T00:00:00.000Z',
    groups: [{ label: 'Northstar', leaders: [], pack: {}, openReqs: [], people: {}, weeks: [{ weekStart: '2026-09-14T00:00:00.000Z', partial: false, screens: null, hmScreens: 1, panels: 0, hires: 1 }] }],
  });

  it('stores held counts as version 2 and keeps each version as it was made', () => {
    expect(PIPELINE_REVIEW_PAYLOAD_VERSION).toBe(2);
    expect(sanitizePipelineReviewSharePayload(stored(2)).version).toBe(2);
    expect(sanitizePipelineReviewSharePayload(stored(1)).version).toBe(1);
    expect(() => sanitizePipelineReviewSharePayload(stored(3))).toThrow();
  });

  it('reads a version 1 link as stage entries and a version 2 link as held', () => {
    expect(pipelineReviewInterviewMeasure({ version: 1 })).toBe('entered');
    expect(pipelineReviewInterviewMeasure({ version: 2 })).toBe('held');
  });

  it('keeps an unknown count unknown through the round trip', () => {
    const payload = sanitizePipelineReviewSharePayload(stored(2)) as { groups: Array<{ weeks: Parameters<typeof revivePipelineReviewWeeks>[0] }> };
    const [revived] = revivePipelineReviewWeeks(payload.groups[0].weeks);
    expect(revived).toMatchObject({ screens: null, hmScreens: 1, panels: 0, hires: 1 });
  });

  it('reads a count an older link never stored as unknown, never 0', () => {
    const payload = sanitizePipelineReviewSharePayload(stored(1)) as { groups: Array<{ weeks: Parameters<typeof revivePipelineReviewWeeks>[0] }> };
    const [revived] = revivePipelineReviewWeeks(payload.groups[0].weeks);
    expect(revived).toMatchObject({ screensEntered: null, hmScreensEntered: null, panelsEntered: null, hires: 1 });
  });

  it('shows a stored link with no columns its five funnel stages, never the entered columns it never stored', () => {
    expect(STORED_REVIEW_DEFAULT_COLUMNS).toEqual(['screens', 'hmScreens', 'panels', 'offers', 'hires']);
  });
});
