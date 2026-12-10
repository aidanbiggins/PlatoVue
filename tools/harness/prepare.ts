// Bundled by lib.mjs#importTs. A saved dump, prepared the way the app prepares org rows.
import '../../src/weekStart';
import { readFileSync } from 'fs';
import { prepareOrgRows } from '../../src/shared/prepareOrgRows';

export function prepareFromDump(file: string) {
  const dump = JSON.parse(readFileSync(file, 'utf8'));
  const p = prepareOrgRows(dump.raw, dump.config);
  return { requisitions: p.requisitions, candidates: p.candidates, events: p.events, users: p.users, config: p.config, orgStructure: dump.orgStructure ?? null, loadedAt: dump.loadedAt };
}
