#!/usr/bin/env node
/**
 * Candidate names never sit on a row, in a worker message, in a pack or in an
 * export. This audit keeps the identifiers that used to carry them out of the
 * shapes and services, keeps synthetic ids to one minter, and keeps the
 * encryption helper out of functions that do not need it.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const failures = [];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

const rel = (file) => path.relative(root, file);

// 1. Name-bearing identifiers are gone from types, services and workers.
const FORBIDDEN = /\b(candidateName|candidate_name|newHireName)\b/;
const ALLOWED_FILES = new Set([
  'src/productivity-dashboard/services/csvParser.ts',            // reads the raw header into the side map
  'src/productivity-dashboard/services/icimsCsvShared.ts',       // header alias table
  'src/productivity-dashboard/services/aiPiiGateway.ts',         // redaction keys
  'src/productivity-dashboard/services/soWhatScrubber.ts',       // redaction keys
  'src/productivity-dashboard/services/piiService.ts',           // detection of columns before import
  'src/productivity-dashboard/services/importDiagnosticsService.ts', // header alias and ideal-column tables
]);
for (const dir of ['src/productivity-dashboard/types', 'src/productivity-dashboard/services', 'src/productivity-dashboard/workers']) {
  for (const file of walk(path.join(root, dir))) {
    if (ALLOWED_FILES.has(rel(file))) continue;
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (FORBIDDEN.test(line) && !/^\s*(\/\/|\*)/.test(line)) failures.push(`${rel(file)}:${i + 1} carries a name-bearing identifier: ${line.trim().slice(0, 100)}`);
    });
  }
}

// 2. Synthetic candidate ids have one minter and it never sees a name.
for (const file of walk(path.join(root, 'src'))) {
  const text = fs.readFileSync(file, 'utf8');
  if (text.includes('synth_cand_') && rel(file) !== 'src/productivity-dashboard/services/csvParser.ts') {
    failures.push(`${rel(file)} mints or matches synth_cand_ ids; only csvParser.ts may`);
  }
}
const parser = fs.readFileSync(path.join(root, 'src/productivity-dashboard/services/csvParser.ts'), 'utf8');
const minter = parser.slice(parser.indexOf('function synthesizeCandidateId('), parser.indexOf('\n}\n', parser.indexOf('function synthesizeCandidateId(')));
if (/\bname\b/i.test(minter.replace(/\/\/.*$/gm, ''))) failures.push('csvParser.ts synthesizeCandidateId references a name');

// 3. The encryption helper is imported only where plaintext is handled.
const HELPER_IMPORTERS = new Set(['candidate-names', 'greenhouse-backfill', 'greenhouse-webhook']);
const fnRoot = path.join(root, 'supabase/functions');
for (const entry of fs.readdirSync(fnRoot, { withFileTypes: true })) {
  if (!entry.isDirectory() || entry.name === '_shared') continue;
  for (const file of walk(path.join(fnRoot, entry.name))) {
    if (fs.readFileSync(file, 'utf8').includes("_shared/candidateNames.ts") && !HELPER_IMPORTERS.has(entry.name)) {
      failures.push(`${rel(file)} imports the candidate names helper; only ${[...HELPER_IMPORTERS].join(', ')} may`);
    }
  }
}

if (failures.length) {
  console.error('Candidate names audit failed:');
  for (const f of failures) console.error('  - ' + f);
  process.exit(1);
}
console.log('Candidate names audit passed: no name-bearing identifiers in types, services or workers; one synthetic-id minter; helper imported only by the three name functions.');
