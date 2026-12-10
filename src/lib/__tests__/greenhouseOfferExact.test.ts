/**
 * @jest-environment node
 */
// Offer outcomes from an application's COMPLETE offer list, and held
// interviews Greenhouse later says did not take place.
//   1. The pure rules (_shared/greenhouseOfferExact.ts, cancelledHeldPatch).
//   2. ghResilientUpsert keeps "a column the row does not carry is left as
//      stored" for a batch of mixed shapes (measured on PostgREST 2026-10-19:
//      one upsert over the union of keys cleared the omitted column).
//   3. The REAL persistOffers of greenhouse-backfill/index.ts (lifted by name)
//      against an in-memory candidates + events store: a reopened offer clears
//      its acceptance and hire, a moved acceptance leaves no second event, a
//      hired application keeps its hire, and a page without the full list
//      changes nothing it did not see.
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import * as ts from 'typescript';
import { ghEventRow, ghResilientUpsert, groupRowsByShape } from '../../../supabase/functions/_shared/greenhouse';
import { exactAcceptance, offerEventPrefix, staleOfferEventIds } from '../../../supabase/functions/_shared/greenhouseOfferExact';
import { cancelledHeldPatch, type RelatedEvent } from '../../../supabase/functions/_shared/greenhouseInterviewBookings';
import { interviewStatusSightings } from '../../../supabase/functions/_shared/greenhouseV3Adapters/activityPages';

const ORG = 'org-1';

describe('exact offer rules', () => {
  it('writes an acceptance it found, clears one it did not, and never takes a hire from an application Greenhouse marks hired', () => {
    expect(exactAcceptance('2026-09-30T22:15:19.476Z', 'Active')).toBe('write');
    expect(exactAcceptance(null, 'Active')).toBe('clear');
    expect(exactAcceptance(null, 'Transferred')).toBe('clear');
    expect(exactAcceptance(null, 'Hired')).toBe('keep');
  });

  it("removes only the application's own offer events the list no longer produces", () => {
    const stored = [
      'gh-evt-201-offer_accepted-1',
      'gh-evt-201-offer_accepted-2',
      'gh-evt-201-offer_extended-3',
      'gh-evt-2010-offer_accepted-9', // another application whose id starts the same
      'gh-evt-201-int-5',
    ];
    const keep = new Set(['gh-evt-201-offer_accepted-2', 'gh-evt-201-offer_extended-3']);
    expect(offerEventPrefix(201)).toBe('gh-evt-201-offer_');
    expect(staleOfferEventIds(201, stored, keep, 'write')).toEqual(['gh-evt-201-offer_accepted-1']);
    expect(staleOfferEventIds(201, stored, new Set(), 'clear')).toEqual([
      'gh-evt-201-offer_accepted-1', 'gh-evt-201-offer_accepted-2', 'gh-evt-201-offer_extended-3',
    ]);
    // A kept hire keeps its acceptance events.
    expect(staleOfferEventIds(201, stored, new Set(), 'keep')).toEqual(['gh-evt-201-offer_extended-3']);
  });
});

describe('ghResilientUpsert with defaultToNull: false', () => {
  it('groups rows by their exact keys', () => {
    const a = { id: 1, x: 1 };
    const b = { x: 2, id: 2 };
    const c = { id: 3, x: 3, y: null };
    expect(groupRowsByShape([a, c, b])).toEqual([[a, b], [c]]);
  });

  it('sends each shape as its own upsert, so no row is padded with columns it does not carry', async () => {
    const calls: Array<Array<Record<string, unknown>>> = [];
    const client = { from: () => ({ upsert: async (rows: Array<Record<string, unknown>>) => { calls.push(rows); return { error: null }; } }) };
    const rows = [
      { candidate_id: 'a', offer_extended_at: '2024-01-12' },
      { candidate_id: 'b', offer_extended_at: '2025-12-04', offer_accepted_at: '2025-12-05' },
      { candidate_id: 'c', offer_extended_at: '2025-12-06' },
    ];
    await ghResilientUpsert(client, 'candidates', rows, { onConflict: 'candidate_id,organization_id', defaultToNull: false }, 'test');
    expect(calls).toEqual([[rows[0], rows[2]], [rows[1]]]);
  });

  it('leaves a batch alone when every row has the same shape, or when nulls are the default anyway', async () => {
    const calls: unknown[] = [];
    const client = { from: () => ({ upsert: async (rows: unknown[]) => { calls.push(rows); return { error: null }; } }) };
    await ghResilientUpsert(client, 't', [{ a: 1 }, { a: 2 }], { onConflict: 'a', defaultToNull: false }, 'test');
    await ghResilientUpsert(client, 't', [{ a: 1 }, { a: 2, b: 1 }], { onConflict: 'a' }, 'test');
    expect(calls).toHaveLength(2);
  });
});

// ----- The real persistOffers ---------------------------------------------------

const BACKFILL = path.join(__dirname, '../../../supabase/functions/greenhouse-backfill/index.ts');
const backfill = ts.createSourceFile('backfill.ts', fs.readFileSync(BACKFILL, 'utf8'), ts.ScriptTarget.Latest, true);
function lift(names: string[]): string {
  const found = new Set<string>();
  const statements = backfill.statements.filter((s) => {
    if (ts.isFunctionDeclaration(s) && s.name && names.includes(s.name.text)) { found.add(s.name.text); return true; }
    if (ts.isVariableStatement(s)) {
      const hit = s.declarationList.declarations.map((d) => d.name.getText(backfill)).filter((n) => names.includes(n));
      hit.forEach((n) => found.add(n));
      return hit.length > 0;
    }
    return false;
  });
  const missing = names.filter((n) => !found.has(n));
  if (missing.length) throw new Error(`backfill no longer defines: ${missing.join(', ')}`);
  return ts.transpileModule(statements.map((s) => s.getText(backfill)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** In-memory tables with the PostgREST calls persistOffers makes: select / delete with eq and in. */
function store(tables: Record<string, Row[]>) {
  const admin = {
    from: (table: string) => {
      const filters: Array<(r: Row) => boolean> = [];
      let op: 'select' | 'delete' = 'select';
      const builder: any = { // eslint-disable-line @typescript-eslint/no-explicit-any
        select: () => builder,
        delete: () => { op = 'delete'; return builder; },
        eq: (col: string, v: unknown) => { filters.push((r) => r[col] === v); return builder; },
        in: (col: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[col])); return builder; },
        then: (resolve: (v: unknown) => void) => {
          const rows = tables[table] ?? [];
          const hit = rows.filter((r) => filters.every((f) => f(r)));
          if (op === 'delete') tables[table] = rows.filter((r) => !hit.includes(r));
          resolve({ data: JSON.parse(JSON.stringify(hit)), error: null });
        },
      };
      return builder;
    },
  };
  // The upsert the code calls, with PostgREST's per-row merge (columns the row carries win).
  const upsert = async (_a: unknown, table: string, values: Row[], opts: { onConflict: string }) => {
    const keys = opts.onConflict.split(',');
    const rows = (tables[table] ??= []);
    for (const v of values) {
      const existing = rows.find((r) => keys.every((k) => r[k] === v[k]));
      if (existing) Object.assign(existing, JSON.parse(JSON.stringify(v)));
      else rows.push(JSON.parse(JSON.stringify(v)));
    }
  };
  return { admin, upsert, tables };
}

const OFFERS_CODE = lift([
  'persistOffers', 'offerWasDeclined', 'customKeyFor', 'offerText', 'offerNumber', 'yesNo', 'customFieldMoney',
  'moneyFromRule', 'normKey', 'customFieldValue', 'OFFER_TERM_DEFAULT_KEYS', 'OFFER_EXPIRY_KEYS', 'offerExpiry',
]);
async function persistOffers(db: ReturnType<typeof store>, rows: unknown[], exactApps?: number[]): Promise<void> {
  const fn = vm.runInNewContext(`${OFFERS_CODE}\npersistOffers`, {
    console, exports: {}, eventRow: ghEventRow, resilientUpsert: db.upsert, exactAcceptance, staleOfferEventIds,
  });
  await fn(db.admin, ORG, { rows }, {}, undefined, exactApps ? new Set(exactApps) : undefined);
}

const ms = (iso: string) => Date.parse(iso);
const evt = (app: number, kind: string, iso: string, type: string): Row => ({ organization_id: ORG, event_id: `gh-evt-${app}-${kind}-${ms(iso)}`, candidate_id: `gh-app-${app}`, event_type: type, event_at: iso });

describe('persistOffers with the full offer list', () => {
  const ACCEPTED_AT = '2026-02-27T20:15:56.616Z';
  function reopened() {
    return store({
      candidates: [{
        organization_id: ORG, candidate_id: 'gh-app-201', req_id: 'gh-job-7', disposition: 'Active',
        offer_extended_at: '2026-02-24', offer_accepted_at: ACCEPTED_AT, hired_at: ACCEPTED_AT, planned_start_at: '2026-03-16',
      }],
      events: [
        evt(201, 'offer_extended', '2026-02-24', 'OFFER_EXTENDED'),
        evt(201, 'offer_accepted', ACCEPTED_AT, 'OFFER_ACCEPTED'),
        evt(201, 'int', '2026-02-10T17:00:00.000Z', 'INTERVIEW_COMPLETED'),
      ],
    });
  }
  // Greenhouse today: the one offer is open again (Created → 'unresolved'), still sent on Feb 24.
  const reopenedOffer = { id: 9000102004, application_id: 201, sent_at: '2026-02-24', resolved_at: null, starts_at: null, status: 'unresolved', custom_fields: {} };

  it('clears the acceptance and the hire of an offer reopened in Greenhouse, and removes its acceptance event', async () => {
    const db = reopened();
    await persistOffers(db, [reopenedOffer], [201]);
    expect(db.tables.candidates[0]).toMatchObject({ offer_accepted_at: null, hired_at: null, offer_extended_at: '2026-02-24' });
    expect(db.tables.events.map((e) => e.event_type).sort()).toEqual(['INTERVIEW_COMPLETED', 'OFFER_EXTENDED']);
  });

  it('changes nothing it did not see when the page is not the full list (the old rule)', async () => {
    const db = reopened();
    await persistOffers(db, [reopenedOffer]);
    expect(db.tables.candidates[0]).toMatchObject({ offer_accepted_at: ACCEPTED_AT, hired_at: ACCEPTED_AT });
    expect(db.tables.events).toHaveLength(3);
  });

  it('keeps the hire of an application Greenhouse marks hired, even with no accepted offer listed', async () => {
    const db = reopened();
    db.tables.candidates[0].disposition = 'Hired';
    await persistOffers(db, [reopenedOffer], [201]);
    expect(db.tables.candidates[0]).toMatchObject({ offer_accepted_at: ACCEPTED_AT, hired_at: ACCEPTED_AT, planned_start_at: '2026-03-16' });
    expect(db.tables.events.filter((e) => e.event_type === 'OFFER_ACCEPTED')).toHaveLength(1);
  });

  it('leaves one acceptance and one first-sent event when either moved', async () => {
    const db = store({
      candidates: [{ organization_id: ORG, candidate_id: 'gh-app-202', req_id: 'gh-job-7', disposition: 'Hired', offer_extended_at: '2026-09-17' }],
      events: [
        evt(202, 'offer_accepted', '2026-09-09T17:33:58.157Z', 'OFFER_ACCEPTED'),
        evt(202, 'offer_accepted', '2026-09-30T22:15:19.476Z', 'OFFER_ACCEPTED'),
        evt(202, 'offer_extended', '2026-09-17', 'OFFER_EXTENDED'),
      ],
    });
    // Full list: a superseded version first sent Sep 8, and the accepted one.
    await persistOffers(db, [
      { id: 1, application_id: 202, sent_at: '2026-09-08', resolved_at: null, starts_at: null, status: 'deprecated', custom_fields: {} },
      { id: 2, application_id: 202, sent_at: '2026-09-17', resolved_at: '2026-09-30T22:15:19.476Z', starts_at: '2026-10-20', status: 'accepted', custom_fields: {} },
    ], [202]);
    expect(db.tables.events.map((e) => e.event_id).sort()).toEqual([
      `gh-evt-202-offer_accepted-${ms('2026-09-30T22:15:19.476Z')}`,
      `gh-evt-202-offer_extended-${ms('2026-09-08')}`,
    ].sort());
    expect(db.tables.candidates[0]).toMatchObject({ offer_extended_at: '2026-09-08', offer_accepted_at: '2026-09-30T22:15:19.476Z', hired_at: '2026-09-30T22:15:19.476Z', planned_start_at: '2026-10-20' });
  });
});

// ----- Held interviews Greenhouse later says did not take place ------------------

describe('cancelledHeldPatch', () => {
  const NOW = Date.parse('2026-10-19T12:00:00.000Z');
  const held: RelatedEvent = {
    event_id: 'gh-evt-301-int-9001',
    candidate_id: 'gh-app-301',
    event_type: 'SCREEN_COMPLETED',
    event_at: '2026-10-09T19:00:00.000Z',
    metadata: { gh_interview_id: '77', interviewer_ids: ['gh-hm-5'], started_at: '2026-10-09T18:30:00.000Z', ended_at: '2026-10-09T19:00:00.000Z', gh_status: 'complete' },
  };

  it('turns a held screen Greenhouse skipped into a cancelled booking dated by its start', () => {
    const patch = cancelledHeldPatch(held, 'skipped', [held], NOW);
    expect(patch).toEqual({
      event_type: 'INTERVIEW_SCHEDULED',
      event_at: '2026-10-09T18:30:00.000Z',
      metadata: { ...held.metadata, gh_status: 'skipped', cancelled_at: '2026-10-19T12:00:00.000Z' },
    });
  });

  it('does the same for an interview sent back to be scheduled, and drops the scorecard headcount', () => {
    const onsite = { ...held, event_type: 'INTERVIEW_COMPLETED', metadata: { ...held.metadata, scorecards_due: 1 } };
    const patch = cancelledHeldPatch(onsite, 'to_be_scheduled', [onsite], NOW)!;
    expect(patch.metadata.gh_status).toBe('to_be_scheduled');
    expect(patch.metadata).not.toHaveProperty('scorecards_due');
  });

  it('leaves it held when a scorecard from its panel says it took place', () => {
    const card: RelatedEvent = { event_id: 'gh-evt-301-fb-1', candidate_id: 'gh-app-301', event_type: 'FEEDBACK_SUBMITTED', event_at: '2026-10-09T19:20:00.000Z', metadata: { interviewer_id: 'gh-hm-5', gh_interview_id: '77' } };
    expect(cancelledHeldPatch(held, 'skipped', [held, card], NOW)).toBeNull();
  });

  it('changes nothing for a held status, or for a row that is not a held interview', () => {
    expect(cancelledHeldPatch(held, 'complete', [held], NOW)).toBeNull();
    expect(cancelledHeldPatch(held, 'scheduled', [held], NOW)).toBeNull();
    expect(cancelledHeldPatch({ ...held, event_type: 'INTERVIEW_SCHEDULED' }, 'skipped', [], NOW)).toBeNull();
  });

  it('v3 pages carry every listed status, the to_be_scheduled rows the v1 mapping drops included', () => {
    expect(interviewStatusSightings([
      { id: 1, application_id: 301, status: 'to_be_scheduled' },
      { id: 2, application_id: 301, status: 'Skipped' },
      { id: 3, application_id: null, status: 'skipped' },
      { id: 4, application_id: 302, status: '' },
    ])).toEqual([
      { id: 1, application_id: 301, status: 'to_be_scheduled' },
      { id: 2, application_id: 301, status: 'skipped' },
    ]);
  });
});
