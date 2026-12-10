import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { CommandCenterAnswer } from '../CommandCenterAnswer';

jest.mock('../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: jest.fn(() => null) }));

const runway = {
  asOf: new Date('2026-10-22'),
  supply: { screensPerWeek: 116, available: true, windowWeeks: 3 },
  demand: { openReqs: 172, openingsWithoutPipeline: 0, reqsWithoutPipelineIds: [] },
  caveats: [],
  projection: {
    horizonWeeks: 8, expectedHires: 145.3, demand: 198, gap: 52.7, coverage: 0.73,
    hiresInFlight: 79.3, hiresInFlightBeyond: 0, inFlightUntimed: 0, hiresFromNewScreens: 31.6, hiresWithoutScreens: 34.2,
    requiredScreensPerWeek: 311, additionalScreensPerWeek: 195, headroomScreensPerWeek: 510, fitsInHeadroom: true, producingWeeks: 4.4, lagWeeks: 3.6,
  },
} as any;

function setup(overrides: Partial<React.ComponentProps<typeof CommandCenterAnswer>> = {}) {
  const handlers = { onOpenOpenings: jest.fn(), onOpenRunway: jest.fn(), onSeeLive: jest.fn(), onSeeStale: jest.fn(), onSeeBottlenecks: jest.fn() };
  render(
    <CommandCenterAnswer
      runway={runway}
      record={{ n: 7, typicalMiss: 15.8, bias: -12.1, meanActual: 61.3 }}
      onOpenOpenings={handlers.onOpenOpenings}
      onOpenRunway={handlers.onOpenRunway}
      attention={{ live: 72, stale: 66, criticalBottlenecks: 3, onSeeLive: handlers.onSeeLive, onSeeStale: handlers.onSeeStale, onSeeBottlenecks: handlers.onSeeBottlenecks }}
      {...overrides}
    />
  );
  return handlers;
}

describe('CommandCenterAnswer', () => {
  test("answers the page's question with the runway's sentence, and figures that add to it rather than repeat it", () => {
    const h = setup();
    expect(screen.getByText('Short')).toBeTruthy();
    expect(screen.getByText(/about 145 hires are due inside 8 weeks against 198 openings — 53 short/)).toBeTruthy();
    // The figures say what the sentence does not: the reqs, the coverage, what closes it, the track record.
    expect(screen.getByText('on 172 open reqs')).toBeTruthy();
    expect(screen.getByText('73% of the openings')).toBeTruthy();
    expect(screen.getByText('Screens a week to close it')).toBeTruthy();
    expect(screen.getByText('311')).toBeTruthy();
    expect(screen.getByText('195 more than today · room for 510')).toBeTruthy();
    expect(screen.getByText('±16')).toBeTruthy();
    expect(screen.getByText('over 7 past forecasts · usually 12 under what landed')).toBeTruthy();
    fireEvent.click(screen.getByText('198'));
    expect(h.onOpenOpenings).toHaveBeenCalled();
    fireEvent.click(screen.getByText('311'));
    expect(h.onOpenRunway).toHaveBeenCalled();
  });

  test('on track, the third figure is the screening pace, so the box keeps four figures', () => {
    setup({ runway: { ...runway, projection: { ...runway.projection, expectedHires: 210, gap: -12, coverage: 1.06, requiredScreensPerWeek: null, additionalScreensPerWeek: null } } });
    expect(screen.getByText('enough for all 198 openings')).toBeTruthy();
    expect(screen.getByText('Screening pace')).toBeTruthy();
    expect(screen.getByText('a week, last 3 full weeks')).toBeTruthy();
  });

  test('what needs attention: live urgent actions, stale apart, critical bottlenecks, each opening its list', () => {
    const h = setup();
    fireEvent.click(screen.getByRole('button', { name: /72 urgent actions/ }));
    fireEvent.click(screen.getByRole('button', { name: /66 stale/ }));
    fireEvent.click(screen.getByRole('button', { name: /3 critical bottlenecks/ }));
    expect(h.onSeeLive).toHaveBeenCalled();
    expect(h.onSeeStale).toHaveBeenCalled();
    expect(h.onSeeBottlenecks).toHaveBeenCalled();
  });

  test('a view with no track record says so instead of a number', () => {
    setup({ record: null });
    expect(screen.getByText('No track record for this view yet')).toBeTruthy();
  });

  test('offers out lead the attention line, with the lapsed ones apart, each opening its offers', () => {
    const onSee = jest.fn();
    const onSeeLapsed = jest.fn();
    setup({ attention: { live: 0, stale: 0, criticalBottlenecks: 0, onSeeLive: jest.fn(), onSeeStale: jest.fn(), onSeeBottlenecks: jest.fn(), offers: { count: 14, lapsed: 2, onSee, onSeeLapsed } } });
    const links = screen.getAllByRole('button').map(b => b.textContent);
    expect(links).toContain('14 offers out');
    expect(links).toContain('2 offers lapsed');
    expect(screen.queryByText('nothing urgent')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '14 offers out' }));
    expect(onSee).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '2 offers lapsed' }));
    expect(onSeeLapsed).toHaveBeenCalledTimes(1);
  });

  test('no offers out, no offers link; one lapsed reads in the singular', () => {
    setup({ attention: { live: 0, stale: 0, criticalBottlenecks: 0, onSeeLive: jest.fn(), onSeeStale: jest.fn(), onSeeBottlenecks: jest.fn(), offers: { count: 0, lapsed: 0, onSee: jest.fn(), onSeeLapsed: jest.fn() } } });
    expect(screen.queryByText(/offers? out/)).toBeNull();
    expect(screen.getByText('nothing urgent')).toBeTruthy();
  });
});
