// Source contract: the "Candidates Needed" tile must not print a null.
//
// buildPipelineRequirements returns totalCandidatesNeeded: number | null — null
// when some stage has a 0% observed pass rate, so no top-of-funnel volume ever
// reaches one hire. The forecasting screens interpolated the value raw, which
// renders as an empty tile under a "top of funnel" caption. Data truth: show a
// dash and say why, never a number we did not observe.
//
// The tile is deep inside wizard state that only real user steps can reach,
// so this asserts on the source of the render site.

import fs from 'fs';
import path from 'path';

const FUNNEL = path.join(__dirname, '..', '..', 'blueprint', 'BlueprintFunnelFlow.tsx');

// The V2 blueprint's funnel (components/v2/blueprint/BlueprintFunnelFlow.tsx)
// draws each step's count; a step with no measured rate on the way up has no
// count, shows a dash and says why.
describe('Hiring Blueprint (V2) funnel', () => {
  const source = fs.readFileSync(FUNNEL, 'utf8');

  it('falls back to a dash and explains why', () => {
    expect(source).toMatch(/s\.mustEnter\?\.toLocaleString\(\) \?\? NA/);
    expect(source).toContain('A rate on the way is not measured');
  });
});
