/**
 * The Forecasting help describes the page that is there: a per-req table of
 * health, risk, failure mode and predicted fill. It used to describe a
 * week-by-week expected-hires series the page never shows.
 */

import { FORECASTING_PAGE_HELP } from '../../../../help/pageHelp';
import { getFailureModeLabel } from '../../../../types/preMortemTypes';

const text = (v: unknown) => String(v);

describe('FORECASTING_PAGE_HELP', () => {
  const all = [
    text(FORECASTING_PAGE_HELP.whatYouSee),
    text(FORECASTING_PAGE_HELP.howItWorks),
    ...FORECASTING_PAGE_HELP.whatToLookFor,
    ...FORECASTING_PAGE_HELP.watchOutFor,
  ].join('\n');

  it('explains the one on-track rule, the target, the forecast and the drivers', () => {
    // Plan Phase 2: on track = the 75% forecast date on or before the target.
    for (const word of ['75% forecast date', 'time-to-fill goal', 'Greenhouse', 'Forecast column', '10% to 90%', 'benchmark range', 'Expected fills by month', 'risk score', 'Failure mode']) {
      expect(all).toContain(word);
    }
    // The health score is a driver now, not the verdict; there is no Off track or Median date.
    expect(text(FORECASTING_PAGE_HELP.howItWorks)).toMatch(/health score .* is now a driver/);
    expect(all).not.toMatch(/Off track|Median date|70 and above/);
    expect(text(FORECASTING_PAGE_HELP.howItWorks)).toMatch(/higher is riskier/);
  });

  it('names the failure modes the pre-mortem can report', () => {
    const how = text(FORECASTING_PAGE_HELP.howItWorks).toLowerCase();
    expect(how).toContain('empty');
    expect(how).toContain('stalled pipeline');
    expect(how).toContain('offer at risk');
    expect(getFailureModeLabel('HM_DELAY')).toBe('HM bottleneck');
    expect(all).toContain('HM bottleneck');
  });

  it('says where a row and the action button go', () => {
    expect(text(FORECASTING_PAGE_HELP.whatYouSee)).toContain('Open a row for the req drawer');
    expect(text(FORECASTING_PAGE_HELP.whatYouSee)).toContain('Hiring blueprint');
  });

  it('no longer describes a week-by-week expected-hires series', () => {
    expect(all).not.toMatch(/week by week|Week-by-week|Expected hires =/);
  });
});
