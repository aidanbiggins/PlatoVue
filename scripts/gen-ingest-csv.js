#!/usr/bin/env node
/**
 * Generate CSV fixtures from large-fixture.json for ingest perf testing.
 * Outputs: fixtures/ingest-50k-{reqs,cands,events,users}.csv
 * Compatible with csvParser and CSVUpload filename classification.
 */

const fs = require('fs');
const path = require('path');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'large-fixture.json');
const OUT_DIR = path.join(__dirname, '..', 'fixtures');
const TARGET_CANDIDATES = 50_000;

console.time('load fixture');
const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8'));
console.timeEnd('load fixture');

if (!Array.isArray(fixture.candidates) || fixture.candidates.length < TARGET_CANDIDATES) {
  throw new Error(`The source fixture must contain at least ${TARGET_CANDIDATES.toLocaleString()} candidates. Existing CSV fixtures were not changed.`);
}

const reqs = fixture.requisitions;
const cands = fixture.candidates.slice(0, TARGET_CANDIDATES);
const users = fixture.users;
// Events proportional to candidates (fixture has ~4 events per candidate)
const candIds = new Set(cands.map(c => c.candidate_id));
const events = fixture.events
  ? fixture.events.filter(e => candIds.has(e.candidate_id))
  : [];

// Helper: escape CSV value
function esc(v) {
  if (v == null) return '';
  const s = String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function toISO(v) {
  if (!v) return '';
  // Handle ISO strings and epoch numbers
  if (typeof v === 'number') return new Date(v).toISOString();
  return v;
}

// ── Requisitions CSV ──
const reqHeaders = [
  'Requisition ID', 'Job Title', 'Status', 'Recruiter ID', 'Hiring Manager ID',
  'Opened Date', 'Closed Date', 'Location Type', 'Level', 'Job Family',
  'Function', 'Job Family Group'
];

const reqRows = reqs.map(r => [
  esc(r.req_id), esc(r.req_title), esc(r.status), esc(r.recruiter_id),
  esc(r.hiring_manager_id), esc(toISO(r.opened_at)), esc(toISO(r.closed_at)),
  esc(r.location_type), esc(r.level), esc(r.job_family),
  esc(r.function_name), esc(r.job_family_group)
].join(','));

const reqCsv = [reqHeaders.join(','), ...reqRows].join('\n');
fs.writeFileSync(path.join(OUT_DIR, 'ingest-50k-reqs.csv'), reqCsv);
console.log(`Wrote ${reqs.length} requisitions`);

// ── Candidates CSV ──
const candHeaders = [
  'Candidate ID', 'Candidate Name', 'Requisition ID', 'Current Stage',
  'Disposition', 'Applied Date', 'Current Stage Entered Date',
  'Hired Date', 'Offer Extended Date', 'Offer Accepted Date', 'Source'
];

const candRows = cands.map(c => [
  esc(c.candidate_id), esc(c.name), esc(c.req_id), esc(c.current_stage),
  esc(c.disposition), esc(toISO(c.applied_at)), esc(toISO(c.current_stage_entered_at)),
  esc(toISO(c.hired_at)), esc(toISO(c.offer_extended_at)), esc(toISO(c.offer_accepted_at)),
  esc(c.source)
].join(','));

const candCsv = [candHeaders.join(','), ...candRows].join('\n');
fs.writeFileSync(path.join(OUT_DIR, 'ingest-50k-cands.csv'), candCsv);
console.log(`Wrote ${cands.length} candidates`);

// ── Events CSV ──
const eventHeaders = [
  'Event ID', 'Candidate ID', 'Requisition ID', 'Event Type',
  'From Stage', 'To Stage', 'Actor User ID', 'Event At'
];

const eventRows = events.map(e => [
  esc(e.event_id), esc(e.candidate_id), esc(e.req_id), esc(e.event_type),
  esc(e.from_stage), esc(e.to_stage), esc(e.actor_user_id), esc(toISO(e.event_at))
].join(','));

const eventCsv = [eventHeaders.join(','), ...eventRows].join('\n');
fs.writeFileSync(path.join(OUT_DIR, 'ingest-50k-events.csv'), eventCsv);
console.log(`Wrote ${events.length} events`);

// ── Users CSV ──
const userHeaders = ['User ID', 'Name', 'Email', 'Role'];
const userRows = users.map(u => [
  esc(u.user_id), esc(u.name), esc(u.email), esc(u.role)
].join(','));

const userCsv = [userHeaders.join(','), ...userRows].join('\n');
fs.writeFileSync(path.join(OUT_DIR, 'ingest-50k-users.csv'), userCsv);
console.log(`Wrote ${users.length} users`);

// Summary
const totalSize = (
  fs.statSync(path.join(OUT_DIR, 'ingest-50k-reqs.csv')).size +
  fs.statSync(path.join(OUT_DIR, 'ingest-50k-cands.csv')).size +
  fs.statSync(path.join(OUT_DIR, 'ingest-50k-events.csv')).size +
  fs.statSync(path.join(OUT_DIR, 'ingest-50k-users.csv')).size
);
console.log(`Total CSV size: ${(totalSize / 1024 / 1024).toFixed(1)} MB`);
