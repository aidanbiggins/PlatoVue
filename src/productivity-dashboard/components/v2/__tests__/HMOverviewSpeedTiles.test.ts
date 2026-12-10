// Speed & benchmarks on Hiring managers shows the team's feedback wait once.
// "Median feedback wait" already is the team figure (and follows the
// selection); an "Average across HMs" tile beside it was the same wait again.
import * as fs from 'fs';
import * as path from 'path';

const source = fs.readFileSync(path.join(__dirname, '..', 'HMOverviewV2.tsx'), 'utf8');

describe('HMOverviewV2 speed tiles', () => {
  it('has Median feedback wait and Median review time, and no Average across HMs tile', () => {
    expect(source).toContain('Median feedback wait');
    expect(source).toContain('Median review time');
    expect(source).not.toMatch(/Average across HMs/);
    expect(source).not.toMatch(/teamMedianLabel/);
  });
});
