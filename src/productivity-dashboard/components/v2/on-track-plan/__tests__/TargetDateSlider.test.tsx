// TargetDateSlider tests — interactive pill bar with stage-colored segments
// Covers: labels, stage segments, verdict zones, ETA delta, interaction, keyboard, status badges, exploring indicator

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { TargetDateSlider } from '../TargetDateSlider';
import type { PrecomputedRange, HiringWaterfall, WaterfallStage } from '../../../../types/waterfallTypes';

// ── Fixtures ──

const DAY_MS = 86400000;

function makeStages(): WaterfallStage[] {
  const now = new Date('2026-02-20');
  return [
    {
      stage: 'SOURCING', label: 'Sourcing', ownerType: 'recruiter', ownerLabel: 'Recruiter',
      volumeNeeded: 10, volumeCurrent: 5, volumeGap: 5, conversionRate: 0.5,
      effortTotalHours: 8, effortPerCandidateMinutes: 30, participantCount: 1,
      calendarWindow: { start: now, end: now, durationBusinessDays: 14 },
      capacity: { requiredHoursPerWeek: 4, availableHoursPerWeek: 10, utilizationPercent: 40, source: 'estimated' },
      stageStatus: 'ok',
    },
    {
      stage: 'SCREEN', label: 'Recruiter Screen', ownerType: 'recruiter', ownerLabel: 'Recruiter',
      volumeNeeded: 5, volumeCurrent: 3, volumeGap: 2, conversionRate: 0.5,
      effortTotalHours: 4, effortPerCandidateMinutes: 30, participantCount: 1,
      calendarWindow: { start: now, end: now, durationBusinessDays: 7 },
      capacity: { requiredHoursPerWeek: 2, availableHoursPerWeek: 10, utilizationPercent: 20, source: 'estimated' },
      stageStatus: 'ok',
    },
    {
      stage: 'HM_SCREEN', label: 'HM Screen', ownerType: 'hm', ownerLabel: 'Hiring Manager',
      volumeNeeded: 3, volumeCurrent: 2, volumeGap: 1, conversionRate: 0.6,
      effortTotalHours: 3, effortPerCandidateMinutes: 45, participantCount: 1,
      calendarWindow: { start: now, end: now, durationBusinessDays: 5 },
      capacity: { requiredHoursPerWeek: 2, availableHoursPerWeek: 5, utilizationPercent: 40, source: 'estimated' },
      stageStatus: 'ok',
    },
    {
      stage: 'ONSITE', label: 'Onsite + Debrief', ownerType: 'panel', ownerLabel: 'Interview Panel',
      volumeNeeded: 2, volumeCurrent: 1, volumeGap: 1, conversionRate: 0.5,
      effortTotalHours: 8, effortPerCandidateMinutes: 120, participantCount: 4,
      calendarWindow: { start: now, end: now, durationBusinessDays: 7 },
      capacity: { requiredHoursPerWeek: 4, availableHoursPerWeek: 8, utilizationPercent: 50, source: 'estimated' },
      stageStatus: 'tight',
    },
    {
      stage: 'OFFER', label: 'Offer', ownerType: 'recruiter', ownerLabel: 'Recruiter',
      volumeNeeded: 1, volumeCurrent: 0, volumeGap: 1, conversionRate: 0.8,
      effortTotalHours: 2, effortPerCandidateMinutes: 60, participantCount: 1,
      calendarWindow: { start: now, end: now, durationBusinessDays: 5 },
      capacity: { requiredHoursPerWeek: 1, availableHoursPerWeek: 10, utilizationPercent: 10, source: 'estimated' },
      stageStatus: 'ok',
    },
  ];
}

/** Create a sweep from sweepStart to sweepStart + totalDays */
function makePrecomputed(opts: {
  sweepStart?: Date;
  totalDays?: number;
  infeasibleDayOffsets?: number[];
  statusAtDay?: Record<number, 'on_track' | 'at_risk' | 'off_track'>;
  includeStages?: boolean;
} = {}): PrecomputedRange {
  const sweepStart = opts.sweepStart ?? new Date('2026-02-23');
  const totalDays = opts.totalDays ?? 180;
  const sweepEnd = new Date(sweepStart.getTime() + totalDays * DAY_MS);
  const infeasibleDates = new Set<string>();
  const results = new Map<string, HiringWaterfall | null>();
  const includeStages = opts.includeStages !== false; // default true

  for (let d = 0; d <= totalDays; d++) {
    const date = new Date(sweepStart.getTime() + d * DAY_MS);
    const dateStr = date.toISOString().slice(0, 10);

    if (opts.infeasibleDayOffsets?.includes(d)) {
      infeasibleDates.add(dateStr);
      results.set(dateStr, null);
    } else {
      const status = opts.statusAtDay?.[d] ?? 'on_track';
      results.set(dateStr, {
        targetStartDate: date,
        targetHires: 1,
        computedAt: new Date('2026-02-20'),
        stages: includeStages ? makeStages() : [],
        overallStatus: status,
        bottleneck: null,
        commitments: [],
        confidence: 'high',
        resolutionOptions: [],
        provenance: {
          cohortKey: 'test',
          sampleSize: 100,
          conversionRatesUsed: {},
          stageDurationsUsed: {},
          capacitySources: {},
          notes: [],
        },
      });
    }
  }

  return {
    sweepStartDate: sweepStart,
    sweepEndDate: sweepEnd,
    results,
    infeasibleDates,
    sweepDurationMs: 50,
  };
}

// ── Tests ──

describe('TargetDateSlider', () => {
  const defaultProps = () => ({
    precomputed: makePrecomputed(),
    committedDate: null as Date | null,
    currentDate: new Date('2026-04-15'),
    onChange: jest.fn(),
    etaDate: null as Date | null,
  });

  describe('Labels', () => {
    test('renders "Today" and "+6mo" endpoint labels', () => {
      render(<TargetDateSlider {...defaultProps()} />);

      expect(screen.getByText('Today')).toBeTruthy();
      expect(screen.getByText('+6mo')).toBeTruthy();
    });

    test('renders target date label', () => {
      render(<TargetDateSlider {...defaultProps()} />);

      expect(screen.getByText(/Target:/)).toBeTruthy();
      expect(screen.getAllByText(/Apr 15, 2026/).length).toBeGreaterThanOrEqual(1);
    });

    test('says there is no target when no currentDate, and invents none', () => {
      const props = defaultProps();
      props.currentDate = null;
      render(<TargetDateSlider {...props} />);

      expect(screen.getByText('No target set')).toBeTruthy();
      expect(screen.queryByText(/Target:/)).toBeNull();
    });

    test('on a narrow phone track, drops month names that would print into the end labels', () => {
      // 7% of a 256px track is 18px: "Mar" ran into "Today" and "Aug" into
      // "+6mo". Clearance is measured in pixels once the axis has a width.
      const rect = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
        width: 256, height: 20, top: 0, left: 0, right: 256, bottom: 20, x: 0, y: 0, toJSON: () => ({}),
      } as DOMRect);
      try {
        render(<TargetDateSlider {...defaultProps()} />);
        // Sweep Feb 23 → Aug 22: Apr 1 sits ~53px in, Aug 1 ~30px from the end.
        expect(screen.getByText('Apr')).toBeTruthy();
        expect(screen.getByText('Jul')).toBeTruthy();
        expect(screen.queryByText('Aug')).toBeNull();
        expect(screen.getByText('Today')).toBeTruthy();
        expect(screen.getByText('+6mo')).toBeTruthy();
      } finally {
        rect.mockRestore();
      }
    });

    test('marks the first of each month on the axis', () => {
      render(<TargetDateSlider {...defaultProps()} />);

      // Sweep: Feb 23 → Aug 22, 2026. Mar 1 sits under "Today" and is left
      // unlabelled; Apr–Aug read clear of the two ends.
      for (const month of ['Apr', 'May', 'Jun', 'Jul', 'Aug']) {
        expect(screen.getByText(month)).toBeTruthy();
      }
      expect(screen.queryByText('Mar')).toBeNull();
    });
  });

  describe('ETA label', () => {
    test('shows ETA date with negative delta (on-track) in success color', () => {
      const props = defaultProps();
      props.etaDate = new Date('2026-04-10');
      render(<TargetDateSlider {...props} />);

      const etaSpan = screen.getByText(/Earliest target:.*-5d/);
      expect(etaSpan).toBeTruthy();
      expect(etaSpan.className).toContain('text-success');
    });

    test('shows ETA date with positive delta (behind) in destructive color', () => {
      const props = defaultProps();
      props.etaDate = new Date('2026-05-15');
      render(<TargetDateSlider {...props} />);

      const etaSpan = screen.getByText(/Earliest target:.*\+30d/);
      expect(etaSpan).toBeTruthy();
      expect(etaSpan.className).toContain('text-destructive');
    });

    test('does not show ETA label when no etaDate', () => {
      render(<TargetDateSlider {...defaultProps()} />);

      expect(screen.queryByText(/ETA:/)).toBeNull();
    });
  });

  describe('Stage segments', () => {
    test('renders stage-colored segments for feasible date', () => {
      render(<TargetDateSlider {...defaultProps()} />);

      expect(screen.getByTestId('stage-segments')).toBeTruthy();
      expect(screen.getByTestId('stage-sourcing')).toBeTruthy();
      expect(screen.getByTestId('stage-screen')).toBeTruthy();
      expect(screen.getByTestId('stage-hm_screen')).toBeTruthy();
      expect(screen.getByTestId('stage-onsite')).toBeTruthy();
      expect(screen.getByTestId('stage-offer')).toBeTruthy();
    });

    test('segment widths are proportional to durationBusinessDays', () => {
      render(<TargetDateSlider {...defaultProps()} />);

      // Total = 14+7+5+7+5 = 38 biz days
      const sourcing = screen.getByTestId('stage-sourcing');
      // 14/38 = ~36.8%
      expect(sourcing.style.width).toBe('36.84210526315789%');
    });

    test('renders stage legend with all stage labels', () => {
      render(<TargetDateSlider {...defaultProps()} />);

      expect(screen.getByTestId('stage-legend')).toBeTruthy();
      expect(screen.getByText('Sourcing')).toBeTruthy();
      expect(screen.getByText('Recruiter Screen')).toBeTruthy();
      expect(screen.getByText('HM Screen')).toBeTruthy();
      expect(screen.getByText('Onsite + Debrief')).toBeTruthy();
      expect(screen.getByText('Offer')).toBeTruthy();
    });

    test('no stage segments when date is infeasible', () => {
      const props = defaultProps();
      props.precomputed = makePrecomputed({ infeasibleDayOffsets: [51] }); // day 51 = Apr 15
      render(<TargetDateSlider {...props} />);

      expect(screen.queryByTestId('stage-segments')).toBeNull();
      expect(screen.queryByTestId('stage-legend')).toBeNull();
    });

    test('no stage segments when stages array is empty', () => {
      const props = defaultProps();
      props.precomputed = makePrecomputed({ includeStages: false });
      render(<TargetDateSlider {...props} />);

      expect(screen.queryByTestId('stage-segments')).toBeNull();
    });
  });

  describe('Verdict zones', () => {
    test('renders green on-track zone when projected fill is before target', () => {
      const props = defaultProps();
      props.etaDate = new Date('2026-04-10');
      render(<TargetDateSlider {...props} />);

      expect(screen.getByTestId('verdict-zone-on-track')).toBeTruthy();
      expect(screen.queryByTestId('verdict-zone-at-risk')).toBeNull();
    });

    test('renders red hatched zone when projected fill is after target', () => {
      const props = defaultProps();
      props.etaDate = new Date('2026-05-15');
      render(<TargetDateSlider {...props} />);

      expect(screen.getByTestId('verdict-zone-at-risk')).toBeTruthy();
      expect(screen.queryByTestId('verdict-zone-on-track')).toBeNull();
    });

    test('no verdict zones without etaDate', () => {
      render(<TargetDateSlider {...defaultProps()} />);

      expect(screen.queryByTestId('verdict-zone-on-track')).toBeNull();
      expect(screen.queryByTestId('verdict-zone-at-risk')).toBeNull();
    });
  });

  describe('ETA marker line', () => {
    test('renders marker line at projected fill position', () => {
      const props = defaultProps();
      props.etaDate = new Date('2026-04-10');
      render(<TargetDateSlider {...props} />);

      expect(screen.getByTestId('eta-marker-on-track')).toBeTruthy();
    });

    test('marker uses on-track testid when projected fill is before target', () => {
      const props = defaultProps();
      props.etaDate = new Date('2026-04-10');
      render(<TargetDateSlider {...props} />);

      expect(screen.getByTestId('eta-marker-on-track')).toBeTruthy();
      expect(screen.queryByTestId('eta-marker-at-risk')).toBeNull();
    });

    test('marker uses at-risk testid when projected fill is after target', () => {
      const props = defaultProps();
      props.etaDate = new Date('2026-05-15');
      render(<TargetDateSlider {...props} />);

      expect(screen.getByTestId('eta-marker-at-risk')).toBeTruthy();
      expect(screen.queryByTestId('eta-marker-on-track')).toBeNull();
    });
  });

  describe('Pill track shape', () => {
    test('track container is a 44px pill on a phone and h-8 from md up', () => {
      const { container } = render(<TargetDateSlider {...defaultProps()} />);

      const track = container.querySelector('.rounded-full.overflow-hidden');
      expect(track).toBeTruthy();
      expect(track?.className).toContain('h-11');
      expect(track?.className).toContain('md:h-8');
      // Inset from the viewport edges below md so a drag does not start in
      // Safari's back-swipe zone.
      expect(track?.parentElement?.className).toContain('px-4');
      expect(track?.parentElement?.className).toContain('md:px-0');
    });

    test('dated layers ride a rail inset from the pill ends, so a handle at Today is not clipped', () => {
      // The pill clips to its rounded shape. With the handle on the pill's own
      // edge, an unset slider resting at Today drew a half-moon; on a rail
      // 12px in, the 8x36 touch handle sits inside the 44px curve.
      const props = defaultProps();
      props.currentDate = null;
      props.etaDate = new Date('2026-04-10');
      const { container } = render(<TargetDateSlider {...props} />);

      const rail = screen.getByTestId('slider-rail');
      expect(rail.className).toMatch(/\bleft-3\b/);
      expect(rail.className).toMatch(/\bright-3\b/);
      expect(rail.contains(screen.getByRole('slider'))).toBe(true);
      expect(rail.contains(screen.getByTestId('eta-marker-neutral'))).toBe(true);
      // The axis and the marker's name share the rail's inset, so a tick sits
      // under the date the handle picks there.
      expect(screen.getByTestId('slider-axis').className).toMatch(/\bmx-3\b/);
      expect(screen.getByTestId('eta-marker-label').className).toMatch(/\bmx-3\b/);
      // The focus ring moves to the pill, where it reads as the control's edge.
      const track = container.querySelector('.rounded-full.overflow-hidden');
      expect(track?.className).toContain('has-[:focus-visible]:ring-2');
      expect(screen.getByRole('slider').className).not.toContain('focus-visible:ring-2');
      expect(screen.getByRole('slider').className).toContain('focus-visible:outline-none');
    });
  });

  describe('Interaction', () => {
    test('onChange fires with new date when slider value changes', () => {
      const onChange = jest.fn();
      const props = { ...defaultProps(), onChange };
      render(<TargetDateSlider {...props} />);

      const slider = screen.getByRole('slider');
      fireEvent.change(slider, { target: { value: '30' } });

      expect(onChange).toHaveBeenCalledTimes(1);
      const calledDate = onChange.mock.calls[0][0] as Date;
      expect(calledDate.toISOString().slice(0, 10)).toBe('2026-03-25');
    });

    test('slider fills track as touch target', () => {
      render(<TargetDateSlider {...defaultProps()} />);

      const slider = screen.getByRole('slider');
      expect(slider.className).toContain('absolute');
      expect(slider.className).toContain('inset-0');
    });
  });

  describe('Keyboard', () => {
    test('Home key sets to sweep start date', () => {
      const onChange = jest.fn();
      const props = { ...defaultProps(), onChange };
      render(<TargetDateSlider {...props} />);

      const slider = screen.getByRole('slider');
      fireEvent.keyDown(slider, { key: 'Home' });

      expect(onChange).toHaveBeenCalledTimes(1);
      const calledDate = onChange.mock.calls[0][0] as Date;
      expect(calledDate.toISOString().slice(0, 10)).toBe('2026-02-23');
    });

    test('End key sets to sweep end date', () => {
      const onChange = jest.fn();
      const props = { ...defaultProps(), onChange };
      render(<TargetDateSlider {...props} />);

      const slider = screen.getByRole('slider');
      fireEvent.keyDown(slider, { key: 'End' });

      expect(onChange).toHaveBeenCalledTimes(1);
      const calledDate = onChange.mock.calls[0][0] as Date;
      expect(calledDate.toISOString().slice(0, 10)).toBe('2026-08-22');
    });

    test('Shift+ArrowRight jumps 7 days forward', () => {
      const onChange = jest.fn();
      const props = { ...defaultProps(), onChange };
      render(<TargetDateSlider {...props} />);

      const slider = screen.getByRole('slider');
      fireEvent.keyDown(slider, { key: 'ArrowRight', shiftKey: true });

      expect(onChange).toHaveBeenCalledTimes(1);
      const calledDate = onChange.mock.calls[0][0] as Date;
      expect(calledDate.toISOString().slice(0, 10)).toBe('2026-04-22');
    });
  });

  describe('Status badge', () => {
    test('shows a neutral capacity badge, never On track, when the date result is on_track', () => {
      const props = defaultProps();
      render(<TargetDateSlider {...props} />);

      expect(screen.getByText('Capacity OK')).toBeTruthy();
      expect(screen.queryByText('On track')).toBeNull();
    });

    test('shows Not feasible badge when current date is infeasible', () => {
      const props = defaultProps();
      props.precomputed = makePrecomputed({ infeasibleDayOffsets: [51] });
      render(<TargetDateSlider {...props} />);

      expect(screen.getByText('Not feasible')).toBeTruthy();
    });
  });

  describe('Target source', () => {
    test('names where the committed target comes from, next to the target', () => {
      render(<TargetDateSlider {...defaultProps()} committedDate={new Date('2026-04-15')} committedSource="time-to-fill goal" />);
      expect(screen.getByText(/Target: Apr 15, 2026/).textContent).toContain('time-to-fill goal');
      expect(screen.getByRole('slider').getAttribute('aria-label')).toContain('time-to-fill goal');
    });
  });

  describe('Exploring indicator', () => {
    test('shows Exploring badge when slider moves away from committed date', () => {
      const props = defaultProps();
      props.committedDate = new Date('2026-04-01');
      props.currentDate = new Date('2026-04-15');
      render(<TargetDateSlider {...props} />);

      expect(screen.getByText('Exploring')).toBeTruthy();
    });

    test('does not show Exploring badge when at committed date', () => {
      const props = defaultProps();
      props.committedDate = new Date('2026-04-15');
      props.currentDate = new Date('2026-04-15');
      render(<TargetDateSlider {...props} />);

      expect(screen.queryByText('Exploring')).toBeNull();
    });

    test('does not show Exploring badge when no committed date', () => {
      const props = defaultProps();
      props.committedDate = null;
      render(<TargetDateSlider {...props} />);

      expect(screen.queryByText('Exploring')).toBeNull();
    });
  });

  describe('Accessibility', () => {
    test('slider has aria-label with current date', () => {
      render(<TargetDateSlider {...defaultProps()} />);

      const slider = screen.getByRole('slider');
      expect(slider.getAttribute('aria-label')).toContain('Apr 15, 2026');
    });

    test('aria-label names the marked date as the earliest achievable target', () => {
      const props = defaultProps();
      props.etaDate = new Date('2026-05-15');
      render(<TargetDateSlider {...props} />);

      const slider = screen.getByRole('slider');
      // "Projected" on this page is the median date; the marker is not it.
      expect(slider.getAttribute('aria-label')).toContain('Earliest achievable target: May 15, 2026');
      expect(slider.getAttribute('aria-label')).not.toContain('Projected');
    });

    test('aria-valuetext includes date and status', () => {
      render(<TargetDateSlider {...defaultProps()} />);

      const slider = screen.getByRole('slider');
      const valueText = slider.getAttribute('aria-valuetext') ?? '';
      expect(valueText).toContain('Apr 15, 2026');
      expect(valueText).toContain('Capacity OK');
      expect(valueText).not.toContain('On track');
    });
  });

  describe('Infeasible hatching', () => {
    test('renders hatching overlay when infeasible dates exist', () => {
      const props = defaultProps();
      props.precomputed = makePrecomputed({ infeasibleDayOffsets: [0, 1, 2, 3, 4] });
      render(<TargetDateSlider {...props} />);

      expect(screen.getByTestId('infeasible-hatching')).toBeTruthy();
    });

    test('no hatching overlay when no infeasible dates', () => {
      render(<TargetDateSlider {...defaultProps()} />);

      expect(screen.queryByTestId('infeasible-hatching')).toBeNull();
    });
  });

  describe('etaDate === null behavior', () => {
    test('no marker line when etaDate is null', () => {
      const props = defaultProps();
      props.etaDate = null;
      render(<TargetDateSlider {...props} />);

      expect(screen.queryByTestId('eta-marker-on-track')).toBeNull();
      expect(screen.queryByTestId('eta-marker-at-risk')).toBeNull();
    });

    test('no verdict zones when etaDate is null', () => {
      const props = defaultProps();
      props.etaDate = null;
      render(<TargetDateSlider {...props} />);

      expect(screen.queryByTestId('verdict-zone-on-track')).toBeNull();
      expect(screen.queryByTestId('verdict-zone-at-risk')).toBeNull();
    });

    test('no ETA label when etaDate is null', () => {
      const props = defaultProps();
      props.etaDate = null;
      render(<TargetDateSlider {...props} />);

      expect(screen.queryByText(/ETA:/)).toBeNull();
    });

    test('status badge still renders from precomputed data when etaDate is null', () => {
      const props = defaultProps();
      props.etaDate = null;
      render(<TargetDateSlider {...props} />);

      expect(screen.getByText('Capacity OK')).toBeTruthy();
    });
  });

  // ── No target date: the projection still has a place on the track ──

  describe('no target date', () => {
    function noTargetProps() {
      const props = defaultProps();
      props.currentDate = null;
      props.precomputed = makePrecomputed({ infeasibleDayOffsets: [0, 1, 2, 3, 4] });
      props.etaDate = new Date('2026-05-15');
      return props;
    }

    test('the ETA marker is drawn, with no verdict colour', () => {
      render(<TargetDateSlider {...noTargetProps()} />);

      expect(screen.getByTestId('eta-marker-neutral')).toBeTruthy();
      expect(screen.queryByTestId('eta-marker-at-risk')).toBeNull();
      expect(screen.queryByTestId('eta-marker-on-track')).toBeNull();
    });

    test('the track is not hatched — nothing is infeasible until a date is set', () => {
      render(<TargetDateSlider {...noTargetProps()} />);

      expect(screen.queryByTestId('infeasible-hatching')).toBeNull();
    });

    test('names the projected date on its marker and says there is no target, with no delta', () => {
      render(<TargetDateSlider {...noTargetProps()} />);

      const label = screen.getByTestId('eta-marker-label');
      expect(label.textContent).toContain('Earliest target · May 15');
      expect(label.textContent).toContain('Earliest achievable target: May 15, 2026');
      expect(screen.getByText('No target set')).toBeTruthy();
      expect(screen.queryByText(/ETA:/)).toBeNull();
    });

    test('a 75% confidence stand-in is named as such, never as the earliest target', () => {
      // The sweep found no achievable target, so the marker is the plan's 75%
      // confidence date: calling it "Earliest target" would be untrue.
      render(<TargetDateSlider {...noTargetProps()} etaSource="p75" />);

      const label = screen.getByTestId('eta-marker-label');
      expect(label.textContent).toContain('75% confidence · May 15');
      expect(label.textContent).toContain('75% confidence date: May 15, 2026');
      expect(label.textContent).not.toContain('Earliest');
      expect(screen.getByRole('slider').getAttribute('aria-label')).toContain('75% confidence date: May 15, 2026');
    });

    test.each([
      // Sweep is Feb 23 + 180 days; each date's position on the track.
      ['near the start (20%)', '2026-03-31', 'none'],
      ['mid-track (45%)', '2026-05-15', 'translateX(-50%)'],
      ['near the end (80%)', '2026-07-19', 'translateX(-100%)'],
    ])('the marker name stays inside the track %s', (_where, iso, transform) => {
      // A ~150px name centred within a quarter of either end of a 296px phone
      // track runs past the track's inset into the page margin.
      const props = noTargetProps();
      props.etaDate = new Date(iso);
      render(<TargetDateSlider {...props} />);

      const name = screen.getByTestId('eta-marker-label').firstElementChild as HTMLElement;
      expect(name.style.transform).toBe(transform);
    });

    test('marks the slider unset, so a mouse sees the thumb on reach and a finger always', () => {
      // index.css hides the thumb of an unset `target-date-range` until hover
      // or focus, and shows it at rest under a coarse pointer.
      const { rerender } = render(<TargetDateSlider {...noTargetProps()} />);

      const slider = screen.getByRole('slider');
      expect(slider.className).toContain('target-date-range');
      expect(slider.hasAttribute('data-unset')).toBe(true);
      // How to try a date is in the page's help, not beside the track.
      expect(screen.queryByText(/Slide along the track/)).toBeNull();

      rerender(<TargetDateSlider {...noTargetProps()} currentDate={new Date('2026-05-01')} />);
      expect(screen.getByRole('slider').hasAttribute('data-unset')).toBe(false);
    });
  });

  describe('Passed target date', () => {
    // The sweep starts today; a target before it used to clamp to day 0 and
    // draw the thumb at "Today" while the caption said the real date.
    const passedProps = () => ({ ...defaultProps(), currentDate: new Date('2026-02-10') });

    test('names the passed target at the track start and hides the thumb instead of parking it at Today', () => {
      render(<TargetDateSlider {...passedProps()} />);

      const label = screen.getByTestId('target-passed-label');
      expect(label.textContent).toContain('Target · Feb 10 (passed)');
      expect(screen.getByRole('slider').getAttribute('data-unset')).not.toBeNull();
      expect(screen.getByText('Target: Feb 10, 2026 (passed)')).toBeTruthy();
    });

    test('tells a screen reader the target has passed, not "Today, On track"', () => {
      render(<TargetDateSlider {...passedProps()} />);

      const valueText = screen.getByRole('slider').getAttribute('aria-valuetext') ?? '';
      expect(valueText).toContain('Feb 10, 2026');
      expect(valueText).toContain('target has passed');
      expect(valueText).not.toContain('On track');
    });

    test('draws nothing extra for a target on the track', () => {
      render(<TargetDateSlider {...defaultProps()} />);

      expect(screen.queryByTestId('target-passed-label')).toBeNull();
      expect(screen.getByRole('slider').getAttribute('data-unset')).toBeNull();
      expect(screen.getByText('Target: Apr 15, 2026')).toBeTruthy();
    });
  });

  describe('Projected hire date', () => {
    test('names the projected date under its tick, without a second thumb', () => {
      render(<TargetDateSlider {...defaultProps()} projectedDate={new Date('2026-04-02')} />);
      const tick = screen.getByTestId('projected-tick');
      expect(tick.textContent).toContain('Projected · Apr 2');
      expect(screen.getAllByRole('slider')).toHaveLength(1);
    });

    test('marks nothing when there is no projected date or it falls off the track', () => {
      const { rerender } = render(<TargetDateSlider {...defaultProps()} projectedDate={null} />);
      expect(screen.queryByTestId('projected-tick')).toBeNull();
      rerender(<TargetDateSlider {...defaultProps()} projectedDate={new Date('2027-06-01')} />);
      expect(screen.queryByTestId('projected-tick')).toBeNull();
    });
  });
});
