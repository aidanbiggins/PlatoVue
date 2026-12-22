#!/usr/bin/env node
// The Open Req odds scorecard (plan item 4, S1-S2, measure only): replays the
// odds at past days, scores them against what happened, fits the shrink-to-base
// correction, and prints aggregates only (counts, Brier, AUC, band tables,
// timings; never an id or a name).
//
//   node scripts/forecast-scorecard.mjs --demo                    the example company, pinned
//   node scripts/forecast-scorecard.mjs --fixture fixtures/large-fixture.json --budget-ms inf
//   HARNESS_ORG_ID=<org> node scripts/forecast-scorecard.mjs --every-weeks 4 --max-days 12 --budget-ms inf
//
// --json <file> also writes the same aggregates to a file. Under the
// organization wrapper, write it outside $HARNESS_DIR: that folder is deleted
// when the command exits.
import path from 'node:path';
import { importTs, ROOT } from '../tools/harness/lib.mjs';

const { run } = await importTs(path.join(ROOT, 'tools/harness/forecast-scorecard.ts'));
process.exitCode = run(process.argv.slice(2));
