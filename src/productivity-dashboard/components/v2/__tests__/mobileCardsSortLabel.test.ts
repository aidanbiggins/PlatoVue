// phone-09: a phone's card list whose table starts in a default order (not a
// column) names that order in the Sort by picker instead of "Choose a column".
// Source-level: mounting the Leader View report drags in the whole pack.

import * as fs from 'fs';
import * as path from 'path';

const V2_DIR = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(V2_DIR, rel), 'utf-8');

describe('default-order card lists name their order', () => {
  it('Leader View role cards say Needs attention first on the full page', () => {
    const source = read('leader/LeaderViewReport.tsx');
    expect(source).toMatch(/disclosureLabel: 'Pipeline, people and next step', defaultSortLabel: 'Needs attention first'/);
    expect(source).not.toMatch(/defaultSortLabel: 'Priority'/);
  });

  it('the Sourcers cohort table and the assistant answer table name theirs', () => {
    expect(read('sourcers/SourcersTabV2.tsx')).toContain("defaultSortLabel: 'Sourced first'");
    expect(read('assistant/AnswerTable.tsx')).toContain("defaultSortLabel: 'As answered'");
  });
});
