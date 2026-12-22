/**
 * The first-run button's example data (Tallowbrook through the CSV import):
 * each load has ids of its own, the import reads every row without an error,
 * and what it reads is Tallowbrook's own rows, outcomes and dates.
 */
import { buildExampleDataCsv, newExampleSessionId, type ExampleDataCsv } from '../exampleData';
import { importCsvData, type CsvImportResult } from '../../services/csvParser';
import { extractAllStages, normalizeStage } from '../../services/stageNormalization';
import { transformRawData } from '../../services/rowTransform';
import { generateDemoSnapshots, parseDemoDataForSnapshots } from '../sampleDataGenerator';
import { DEFAULT_CONFIG } from '../../types/config';
import { buildDemoRows, DEMO_SEED, DEMO_STAGE_MAPPINGS } from '../../../components/landing/demo/demoDataset';

const AT = new Date('2026-12-16T15:30:00Z');

const parse = (csv: ExampleDataCsv): CsvImportResult =>
  importCsvData(csv.requisitions, csv.candidates, csv.events, csv.users, DEFAULT_CONFIG.columnMapping);

/** Every id a load writes, by table, and every reference to one. */
function idsOf(result: CsvImportResult) {
  const users = new Set(result.users.data.map(u => u.user_id));
  const reqs = new Set(result.requisitions.data.map(r => r.req_id));
  const candidates = new Set(result.candidates.data.map(c => c.candidate_id));
  const events = new Set(result.events.data.map(e => e.event_id));
  const userRefs: string[] = [];
  for (const r of result.requisitions.data) userRefs.push(r.hiring_manager_id, r.recruiter_id);
  for (const c of result.candidates.data) if (c.sourced_by_id) userRefs.push(c.sourced_by_id);
  const eventRefs: string[] = [];
  for (const e of result.events.data) {
    userRefs.push(e.actor_user_id);
    const m = e.metadata_json ? JSON.parse(e.metadata_json) : null;
    if (!m) continue;
    if (Array.isArray(m.interviewer_ids)) userRefs.push(...m.interviewer_ids);
    if (m.interviewer_id) userRefs.push(m.interviewer_id);
    if (m.responses) userRefs.push(...Object.keys(m.responses));
    if (m.rebooked_from) eventRefs.push(m.rebooked_from);
  }
  return {
    users, reqs, candidates, events, userRefs, eventRefs,
    reqRefs: [...result.candidates.data.map(c => c.req_id), ...result.events.data.map(e => e.req_id)],
    candidateRefs: result.events.data.map(e => e.candidate_id),
  };
}

describe('buildExampleDataCsv', () => {
  const rows = buildDemoRows(AT, DEMO_SEED);
  const csv = buildExampleDataCsv(AT, 'abc123');
  const result = parse(csv);

  it('imports every row of Tallowbrook without an error', () => {
    expect(result.isValid).toBe(true);
    expect(result.criticalErrors).toEqual([]);
    expect([result.requisitions, result.candidates, result.events, result.users].map(t => t.errors)).toEqual([[], [], [], []]);
    expect([result.requisitions, result.candidates, result.events, result.users].map(t => t.data.length))
      .toEqual([rows.requisitions.length, rows.candidates.length, rows.events.length, rows.users.length]);
    // The rows as loaded are the rows the pages read: no events are made up on import.
    expect(result.pendingEventSynthesis).toBeFalsy();
  });

  it('keeps every outcome and every date Tallowbrook has, and adds none', () => {
    // The stored-row path the landing and the Ask eval read, to compare with.
    const stored = transformRawData(rows.requisitions, rows.candidates, rows.events, rows.users);
    // Candidates are written in Tallowbrook's order and numbered from 1.
    expect(result.candidates.data.map(c => c.candidate_id)).toEqual(stored.candidates.map((_, i) => `cand_abc123_${i + 1}`));
    const time = (d: Date | null | undefined) => (d ? d.getTime() : null);
    const dates = ['applied_at', 'first_contacted_at', 'current_stage_entered_at', 'hired_at', 'rejected_at', 'withdrawn_at',
      'offer_extended_at', 'offer_accepted_at', 'offer_declined_at', 'planned_start_at'] as const;
    result.candidates.data.forEach((c, i) => {
      const s = stored.candidates[i];
      expect([c.candidate_id, c.disposition, ...dates.map(f => time(c[f]))]).toEqual([c.candidate_id, s.disposition, ...dates.map(f => time(s[f]))]);
    });
    expect(result.events.data.map(e => [e.event_type, time(e.event_at)])).toEqual(stored.events.map(e => [e.event_type, time(e.event_at)]));
    expect(result.requisitions.data.map(r => [r.status, time(r.opened_at), time(r.closed_at)]))
      .toEqual(stored.requisitions.map(r => [r.status, time(r.ats_opened_at), time(r.closed_at)]));
  });

  it('carries each role\'s open openings as the count the import reads', () => {
    const open = (raw: unknown) => ((raw as { openings: Array<{ status: string }> }).openings).filter(o => o.status === 'open').length;
    expect(result.requisitions.data.map(r => r.raw_data?.open_openings)).toEqual(rows.requisitions.map(r => open(r.raw_data)));
  });

  it('writes every stage as the canonical stage Tallowbrook maps it to, read with no saved mapping', () => {
    const stages = extractAllStages(result.candidates.data, result.events.data);
    // The next visit reads stages under the default config (the import's suggested mapping is not saved).
    expect(stages.filter(stage => normalizeStage(stage, DEFAULT_CONFIG.stageMapping) !== stage)).toEqual([]);
    expect([...stages].sort()).toEqual(DEMO_STAGE_MAPPINGS.map(m => m.canonicalStage).sort());
    // Row by row, the stage is the one Tallowbrook's own mapping gives.
    const canonical = new Map<string, string>(DEMO_STAGE_MAPPINGS.flatMap(m => [[m.atsStage, m.canonicalStage], [m.canonicalStage, m.canonicalStage]]));
    expect(result.candidates.data.map(c => c.current_stage)).toEqual(rows.candidates.map(c => canonical.get(String(c.current_stage))));
    expect(result.events.data.map(e => [e.from_stage, e.to_stage]))
      .toEqual(rows.events.map(e => [e.from_stage ? canonical.get(String(e.from_stage)) : null, e.to_stage ? canonical.get(String(e.to_stage)) : null]));
  });

  it('writes no candidate names, emails or phones', () => {
    expect(result.candidates.names ?? {}).toEqual({});
    const headers = csv.candidates.split('\n')[0];
    expect(headers).not.toMatch(/name|mail|phone|mobile|cell/i);
    for (const name of new Set(rows.names.values())) {
      expect(Object.values(csv).some(text => text.includes(name))).toBe(false);
    }
  });

  it('leaves no Tallowbrook id behind', () => {
    for (const text of Object.values(csv)) expect(text).not.toMatch(/_demo_|gh-app-/);
  });

  it('gives each load ids of its own, with the same rows', () => {
    const a = idsOf(parse(buildExampleDataCsv(AT, 'aaa111')));
    const b = idsOf(parse(buildExampleDataCsv(AT, 'bbb222')));
    for (const key of ['users', 'reqs', 'candidates', 'events'] as const) {
      expect(a[key].size).toBe(b[key].size);
      expect([...a[key]].filter(id => b[key].has(id))).toEqual([]);
    }
    // Every reference points inside its own load.
    for (const load of [a, b]) {
      expect(load.userRefs.filter(id => !load.users.has(id))).toEqual([]);
      expect(load.reqRefs.filter(id => !load.reqs.has(id))).toEqual([]);
      expect(load.candidateRefs.filter(id => !load.candidates.has(id))).toEqual([]);
      expect(load.eventRefs.filter(id => !load.events.has(id))).toEqual([]);
      expect(load.eventRefs.length).toBeGreaterThan(0);
    }
  });

  it('is the same size whatever the day (the Settings line says 38 roles, 6 open, 902 candidates, 4 recruiters)', () => {
    for (const at of ['2026-01-05T10:00:00Z', '2026-06-20T22:00:00Z', '2026-12-21T10:00:00Z']) {
      const r = parse(buildExampleDataCsv(new Date(at), 'size01'));
      expect([
        r.requisitions.data.length,
        r.requisitions.data.filter(q => q.status === 'Open').length,
        r.candidates.data.length,
        r.users.data.filter(u => u.role === 'Recruiter').length,
      ]).toEqual([38, 6, 902, 4]);
    }
  });

  it('makes a session id of six lowercase letters and digits, new each time', () => {
    const ids = Array.from({ length: 20 }, newExampleSessionId);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]{6}$/);
    expect(new Set(ids).size).toBeGreaterThan(1);
    expect(() => buildExampleDataCsv(AT, 'Not-OK')).toThrow();
  });

  it('gives the demo snapshots a canonical stage for every stage it names', () => {
    const parsed = parseDemoDataForSnapshots(csv.candidates, csv.events);
    // event_at is read from its own column, ahead of the quoted metadata.
    expect(parsed.events.map(e => e.event_at.getTime())).toEqual(result.events.data.map(e => e.event_at.getTime()));
    const { snapshotEvents } = generateDemoSnapshots(parsed.candidates, parsed.events, 'org-1', 'test');
    expect(snapshotEvents.length).toBeGreaterThan(0);
    expect(snapshotEvents.filter(e => e.to_value && !e.to_canonical).map(e => e.to_value)).toEqual([]);
  });
});
