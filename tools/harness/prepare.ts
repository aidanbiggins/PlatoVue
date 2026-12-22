// Bundled by lib.mjs#importTs. A saved dump as the browser's ingest leaves it: dates revived
// and enriched, but NOT put through the data boundary (removed applications, undone offers,
// review queues). Each build applies its own boundary in its provider, so a change to the
// boundary shows up as a difference; applied here, both builds would get the new one.
import '../../src/weekStart';
import { readFileSync } from 'fs';
import { transformRawData } from '../../src/productivity-dashboard/services/rowTransform';
import { runEnrichmentPipeline } from '../../src/productivity-dashboard/services/enrichment';
import { liveConfig } from '../../src/productivity-dashboard/services/liveLeaderView';

export function prepareFromDump(file: string) {
  const dump = JSON.parse(readFileSync(file, 'utf8'));
  const t = transformRawData(dump.raw.requisitions, dump.raw.candidates, dump.raw.events, dump.raw.users);
  const e = runEnrichmentPipeline({ requisitions: t.requisitions, candidates: t.candidates, events: t.events, users: t.users });
  return { requisitions: e.requisitions, candidates: e.candidates, events: t.events, users: e.users, config: liveConfig(dump.config), orgStructure: dump.orgStructure ?? null, loadedAt: dump.loadedAt };
}
