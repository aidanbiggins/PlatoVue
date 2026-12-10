#!/usr/bin/env node
/**
 * Generate a large repeatable JSON fixture for browser perf testing.
 *
 * Produces: fixtures/large-fixture.json
 *   - 5,000 requisitions
 *   - 100,000 candidates
 *   - 200,000 events
 *   - 500 recruiters + 200 HMs
 *
 * Deterministic: same output every run (no Math.random, fixed seed).
 *
 * Usage: node fixtures/generate-large-fixture.js
 */

const fs = require('fs');
const path = require('path');

// ── Seeded PRNG (Mulberry32) ────────────────────────────────
function mulberry32(seed) {
  let a = seed | 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(42);
function pick(arr) { return arr[Math.floor(rand() * arr.length)]; }
function randInt(min, max) { return min + Math.floor(rand() * (max - min + 1)); }

// ── Constants ────────────────────────────────────────────────
// Scale: "medium" for initial baseline, "large" for final validation
// Set PERF_SCALE=large for the full 100k dataset
const scale = process.env.PERF_SCALE || 'medium';

const RECRUITER_COUNT = scale === 'large' ? 500 : 100;
const HM_COUNT = scale === 'large' ? 200 : 50;
const REQ_COUNT = scale === 'large' ? 5000 : 1000;
const CANDIDATE_COUNT = scale === 'large' ? 100_000 : 10_000;
const EVENT_COUNT = scale === 'large' ? 200_000 : 20_000;

const FUNCTIONS = ['Engineering', 'Product', 'Sales', 'G&A', 'Marketing', 'Operations', 'Finance', 'Legal', 'HR', 'Other'];
const LOCATION_TYPES = ['Remote', 'Hybrid', 'Onsite'];
const LOCATION_REGIONS = ['AMER', 'EMEA', 'APAC', 'LATAM'];
const REQ_STATUSES = ['Open', 'Open', 'Open', 'Closed', 'OnHold']; // skew towards Open
const HC_TYPES = ['Backfill', 'New', 'Intern', 'Contractor'];
const PRIORITIES = ['P0', 'P1', 'P2', 'P3', null];
const SOURCES = ['Referral', 'Inbound', 'Sourced', 'Agency', 'Internal', 'Other'];
const DISPOSITIONS_ACTIVE = ['Active', 'Active', 'Active']; // most active
const DISPOSITIONS_TERMINAL = ['Rejected', 'Withdrawn', 'Hired'];
const STAGES = ['APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL', 'OFFER'];
const EVENT_TYPES = [
  'STAGE_CHANGE', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED',
  'FEEDBACK_SUBMITTED', 'OUTREACH_SENT', 'SCREEN_COMPLETED',
  'OFFER_REQUESTED', 'OFFER_EXTENDED', 'NOTE_ADDED', 'EMAIL_SENT',
];

const BASE_DATE = new Date('2025-06-01T00:00:00Z').getTime();
const DAY_MS = 86400000;

console.log('Generating large fixture...');
console.log(`  Recruiters: ${RECRUITER_COUNT}, HMs: ${HM_COUNT}`);
console.log(`  Reqs: ${REQ_COUNT}, Candidates: ${CANDIDATE_COUNT}, Events: ${EVENT_COUNT}`);

// ── Generate Users ───────────────────────────────────────────
const users = [];
for (let i = 0; i < RECRUITER_COUNT; i++) {
  users.push({
    user_id: `rec-${i}`,
    name: `Recruiter ${i}`,
    role: 'Recruiter',
    team: `Team ${i % 20}`,
    manager_user_id: null,
    email: `rec${i}@example.com`,
  });
}
for (let i = 0; i < HM_COUNT; i++) {
  users.push({
    user_id: `hm-${i}`,
    name: `Hiring Manager ${i}`,
    role: 'HiringManager',
    team: `Team ${i % 20}`,
    manager_user_id: null,
    email: `hm${i}@example.com`,
  });
}

// ── Generate Requisitions ────────────────────────────────────
const requisitions = [];
for (let i = 0; i < REQ_COUNT; i++) {
  const daysAgo = 10 + (i % 200);
  const openedAt = new Date(BASE_DATE + (200 - daysAgo) * DAY_MS).toISOString();
  const status = pick(REQ_STATUSES);
  const closedAt = status === 'Closed'
    ? new Date(BASE_DATE + (200 - daysAgo + randInt(10, 60)) * DAY_MS).toISOString()
    : null;

  requisitions.push({
    req_id: `REQ-${i}`,
    req_title: `Role ${i} - ${pick(FUNCTIONS)} ${pick(['IC1','IC2','IC3','IC4','IC5'])}`,
    function: pick(FUNCTIONS),
    job_family: `JF-${i % 30}`,
    level: `IC${(i % 5) + 1}`,
    location_type: pick(LOCATION_TYPES),
    location_region: pick(LOCATION_REGIONS),
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: openedAt,
    closed_at: closedAt,
    status,
    hiring_manager_id: `hm-${i % HM_COUNT}`,
    recruiter_id: `rec-${i % RECRUITER_COUNT}`,
    business_unit: null,
    headcount_type: pick(HC_TYPES),
    priority: pick(PRIORITIES),
    candidate_slate_required: false,
    search_firm_used: false,
  });
}

// ── Generate Candidates ──────────────────────────────────────
const candidates = [];
for (let i = 0; i < CANDIDATE_COUNT; i++) {
  const daysAgo = 5 + (i % 150);
  const appliedAt = new Date(BASE_DATE + (200 - daysAgo) * DAY_MS).toISOString();
  const stageIdx = i % STAGES.length;
  const currentStage = STAGES[stageIdx];

  // ~60% active, ~15% rejected, ~10% withdrawn, ~15% hired
  let disposition;
  const r = rand();
  if (r < 0.6) disposition = 'Active';
  else if (r < 0.75) disposition = 'Rejected';
  else if (r < 0.85) disposition = 'Withdrawn';
  else disposition = 'Hired';

  const hiredAt = disposition === 'Hired'
    ? new Date(BASE_DATE + (200 - daysAgo + randInt(15, 45)) * DAY_MS).toISOString()
    : null;
  const hasOffer = disposition === 'Hired' || (currentStage === 'OFFER' && rand() > 0.3);
  const offerAt = hasOffer
    ? new Date(BASE_DATE + (200 - daysAgo + randInt(10, 35)) * DAY_MS).toISOString()
    : null;
  const offerAcceptedAt = disposition === 'Hired' ? hiredAt : null;

  candidates.push({
    candidate_id: `CAN-${i}`,
    name: `Candidate ${i}`,
    req_id: `REQ-${i % REQ_COUNT}`,
    source: pick(SOURCES),
    applied_at: appliedAt,
    first_contacted_at: new Date(BASE_DATE + (200 - daysAgo + 1) * DAY_MS).toISOString(),
    current_stage: currentStage,
    current_stage_entered_at: new Date(BASE_DATE + (200 - daysAgo + stageIdx * 3) * DAY_MS).toISOString(),
    disposition,
    hired_at: hiredAt,
    offer_extended_at: offerAt,
    offer_accepted_at: offerAcceptedAt,
  });
}

// ── Generate Events ──────────────────────────────────────────
const events = [];
for (let i = 0; i < EVENT_COUNT; i++) {
  const daysAgo = 1 + (i % 120);
  const stageIdx = i % STAGES.length;
  events.push({
    event_id: `EVT-${i}`,
    candidate_id: `CAN-${i % CANDIDATE_COUNT}`,
    req_id: `REQ-${i % REQ_COUNT}`,
    event_type: pick(EVENT_TYPES),
    from_stage: STAGES[stageIdx],
    to_stage: STAGES[(stageIdx + 1) % STAGES.length],
    actor_user_id: i % 2 === 0 ? `rec-${i % RECRUITER_COUNT}` : `hm-${i % HM_COUNT}`,
    event_at: new Date(BASE_DATE + (200 - daysAgo) * DAY_MS).toISOString(),
    metadata_json: null,
  });
}

// ── Write fixture ────────────────────────────────────────────
const fixture = { users, requisitions, candidates, events };
const outPath = process.env.PERF_FIXTURE_OUTPUT || path.join(__dirname, 'large-fixture.json');
fs.writeFileSync(outPath, JSON.stringify(fixture));

const sizeMB = (fs.statSync(outPath).size / 1024 / 1024).toFixed(1);
console.log(`\nWrote ${outPath} (${sizeMB} MB)`);
console.log(`  Users: ${users.length}`);
console.log(`  Requisitions: ${requisitions.length}`);
console.log(`  Candidates: ${candidates.length}`);
console.log(`  Events: ${events.length}`);
