// greenhouse-discover's reads (supabase/functions/_shared/greenhouseDiscovery.ts):
// the v3 source returns the v1 shapes the Settings card and the fingerprint
// read, and runDiscovery keeps the per-piece failure rules. Nothing reaches
// Greenhouse: fetch is faked.
import { createV3Session } from '../../../supabase/functions/_shared/greenhouseV3';
import {
  DISCOVERY_STAGE_JOBS,
  archivedWindowStart,
  customFieldToV1,
  runDiscovery,
  v3DiscoverySource,
  type DiscoverySource,
} from '../../../supabase/functions/_shared/greenhouseDiscovery';
import { HarvestError } from '../../../supabase/functions/_shared/greenhouse';

function fakeResponse(body: unknown, status = 200): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { forEach: () => undefined, get: () => null },
    body: null,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

/** A fake Harvest v3 answering GETs by path; records every GET. */
function fakeV3(route: (url: URL) => unknown[] | { status: number }) {
  const gets: URL[] = [];
  const session = createV3Session({ clientId: 'c', clientSecret: 's', subUserId: null }, {
    now: () => 1_000_000,
    sleep: async () => undefined,
    fetchImpl: async (url, init) => {
      if (url === 'https://auth.greenhouse.io/token') return fakeResponse({ token_type: 'Bearer', access_token: 't', expires_in: 3600 });
      expect(init.method).toBe('GET');
      const u = new URL(url);
      gets.push(u);
      const out = route(u);
      return Array.isArray(out) ? fakeResponse(out) : fakeResponse({ message: 'no' }, out.status);
    },
  });
  return { session, gets };
}

const NOW = new Date('2026-10-05T00:00:00.000Z');

function v3Tenant(overrides: { eeocStatus?: number } = {}) {
  return fakeV3((u) => {
    switch (u.pathname) {
      case '/v3/offices': return [{ id: 1, name: 'HQ', location: 'Austin', parent_id: null, primary_in_house_contact_user_id: 9, external_id: null }];
      case '/v3/departments': return [{ id: 2, name: 'Engineering', parent_id: null, external_id: null }];
      case '/v3/users': return [{ id: 3, name: 'A User', primary_email: 'a@x.com', deactivated: false, created_at: '2024-01-01T00:00:00Z' }];
      case '/v3/jobs':
        return u.searchParams.get('status') === 'open' ? [{ id: 10, name: 'Engineer', status: 'open' }] : [{ id: 11, name: 'Old role', status: 'closed' }];
      case '/v3/job_interview_stages': return [{ id: 500 + Number(u.searchParams.get('job_ids')), job_id: Number(u.searchParams.get('job_ids')), name: 'Recruiter Phone Screen', sort_order: 1 }];
      case '/v3/job_interviews': return [];
      case '/v3/custom_fields':
        return u.searchParams.get('field_type') === 'job'
          ? [
            { id: 70, name: 'Level', name_key: 'seniority', field_type: 'job', value_type: 'single_select', active: true, sort_order: 2 },
            { id: 71, name: 'Notes', name_key: 'notes', field_type: 'job', value_type: 'short_text', active: true, sort_order: 1 },
          ]
          : [];
      case '/v3/custom_field_options': return [
        { id: 801, custom_field_id: 70, name: 'Senior', sort_order: 2, external_id: null },
        { id: 800, custom_field_id: 70, name: 'Junior', sort_order: 1, external_id: 'jr' },
      ];
      case '/v3/sources': return [{ id: 20, name: 'LinkedIn', type: { id: 3, name: 'Prospecting' } }];
      case '/v3/eeoc': return overrides.eeocStatus ? { status: overrides.eeocStatus } : [{ id: 1 }];
      default: return [];
    }
  });
}

describe('greenhouse-discover on Harvest v3', () => {
  it('returns every piece in the v1 shape the card and the fingerprint read', async () => {
    const gh = v3Tenant();
    const d = await runDiscovery(v3DiscoverySource(gh.session), { eeocEnabled: true, now: NOW });
    expect(d.offices).toEqual([expect.objectContaining({ id: 1, name: 'HQ', location: { name: 'Austin' }, primary_contact_user_id: 9 })]);
    expect(d.departments).toEqual([expect.objectContaining({ id: 2, name: 'Engineering' })]);
    expect(d.users).toEqual([expect.objectContaining({ id: 3, primary_email_address: 'a@x.com', disabled: false })]);
    expect(d.active_jobs.map((j) => j.id)).toEqual([10]);
    expect(d.archived_jobs.map((j) => j.id)).toEqual([11]);
    expect(d.stage_taxonomy).toEqual([
      { job_id: '10', job_name: 'Engineer', stages: [expect.objectContaining({ id: 510, name: 'Recruiter Phone Screen', job_id: 10 })] },
      { job_id: '11', job_name: 'Old role', stages: [expect.objectContaining({ id: 511, name: 'Recruiter Phone Screen', job_id: 11 })] },
    ]);
    expect(d.sources).toEqual([{ id: 20, name: 'LinkedIn', type: { id: 3, name: 'Prospecting' } }]);
    expect(d.eeoc_available).toBe(true);
    // The field-mapping editor reads name, name_key, active, value_type and option names.
    expect(d.custom_fields.job).toEqual([
      expect.objectContaining({ id: 70, name: 'Level', name_key: 'seniority', active: true, value_type: 'single_select', priority: 2,
        custom_field_options: [{ id: 800, name: 'Junior', priority: 1, external_id: 'jr' }, { id: 801, name: 'Senior', priority: 2, external_id: null }] }),
      expect.objectContaining({ id: 71, name: 'Notes', custom_field_options: [] }),
    ]);
    expect(d.custom_fields.job[0]).not.toHaveProperty('offices');
    expect(d.custom_fields.job[0]).not.toHaveProperty('departments');
  });

  it('asks v3 for exactly what v1 was asked for: open jobs, closed jobs of 24 months, active fields and options, an id-only EEOC probe', async () => {
    const gh = v3Tenant();
    await runDiscovery(v3DiscoverySource(gh.session), { eeocEnabled: true, now: NOW });
    const q = (path: string) => gh.gets.filter((u) => u.pathname === path).map((u) => Object.fromEntries(u.searchParams));
    expect(q('/v3/jobs')).toEqual([
      { per_page: '500', status: 'open' },
      { per_page: '500', status: 'closed', created_at: `gte|${archivedWindowStart(NOW)}` },
    ]);
    expect(archivedWindowStart(NOW)).toBe('2024-10-05T00:00:00.000Z');
    expect(q('/v3/custom_fields').map((p) => [p.field_type, p.active])).toEqual([
      ['candidate', 'true'], ['application', 'true'], ['job', 'true'], ['offer', 'true'],
    ]);
    expect(q('/v3/custom_field_options')).toEqual([{ per_page: '500', active: 'true', custom_field_ids: '70' }]);
    expect(q('/v3/eeoc')).toEqual([{ per_page: '1', fields: 'id' }]);
    expect(new Set(gh.gets.map((u) => u.hostname))).toEqual(new Set(['harvest.greenhouse.io']));
  });

  it('reads EEOC as unavailable on a 403, and skips the probe unless the org opted in', async () => {
    const refused = v3Tenant({ eeocStatus: 403 });
    expect((await runDiscovery(v3DiscoverySource(refused.session), { eeocEnabled: true, now: NOW })).eeoc_available).toBe(false);
    const off = v3Tenant();
    await runDiscovery(v3DiscoverySource(off.session), { eeocEnabled: false, now: NOW });
    expect(off.gets.some((u) => u.pathname === '/v3/eeoc')).toBe(false);
  });

  it('maps a v3 custom field to the v1 row: sort_order becomes priority, options ordered', () => {
    expect(customFieldToV1(
      { id: 1, name: 'Equity Type', name_key: 'equity_type', field_type: 'offer', value_type: 'single_select', active: true, sort_order: 4, private: true },
      [{ id: 9, custom_field_id: 1, name: 'RSU', sort_order: 1, external_id: null }],
    )).toEqual({
      id: 1, name: 'Equity Type', active: true, field_type: 'offer', priority: 4, value_type: 'single_select', private: true,
      required: null, require_approval: null, trigger_new_version: null, name_key: 'equity_type', description: null,
      expose_in_job_board_api: null, api_only: null, template_token_string: null,
      custom_field_options: [{ id: 9, name: 'RSU', priority: 1, external_id: null }],
    });
  });
});

describe('runDiscovery rules', () => {
  function fakeSource(over: Partial<DiscoverySource> = {}): DiscoverySource {
    const jobs = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, name: `Job ${i + 1}` }));
    return {
      version: 'v3',
      offices: async () => [],
      departments: async () => [],
      users: async () => [],
      jobs: async (f) => (f.status === 'open' ? jobs.slice(0, 40) : jobs.slice(40)),
      jobStages: async (id) => {
        if (id === 3) throw new Error('boom');
        return [{ id: Number(id) * 100, name: 'Screen' }];
      },
      customFields: async (type) => {
        if (type === 'application') throw new Error('not enterprise');
        return [{ id: 1, name: type }];
      },
      sources: async () => [],
      eeoc: async () => ({ available: true, rateLimit: { limit: 50, remaining: 49, reset: null } }),
      ...over,
    };
  }

  it('reads stages for the first 50 jobs, skipping a job or a field type that fails', async () => {
    const d = await runDiscovery(fakeSource(), { eeocEnabled: false, now: NOW });
    expect(DISCOVERY_STAGE_JOBS).toBe(50);
    expect(d.stage_taxonomy).toHaveLength(49); // 50 sampled, job 3 failed
    expect(d.stage_taxonomy.some((t) => t.job_id === '3')).toBe(false);
    expect(d.custom_fields.application).toEqual([]);
    expect(d.custom_fields.offer).toEqual([{ id: 1, name: 'offer' }]);
    expect(d.rate_limit).toBeNull();
  });

  it('lets a failure of a whole list propagate (greenhouse-discover answers 401 / 502)', async () => {
    const err = new HarvestError({ status: 401, message: 'Harvest 401', requestId: null, responseHeaders: {} });
    await expect(runDiscovery(fakeSource({ users: async () => { throw err; } }), { eeocEnabled: false, now: NOW })).rejects.toBe(err);
  });

  it('keeps the probe result and its rate limit when EEOC is on', async () => {
    const d = await runDiscovery(fakeSource(), { eeocEnabled: true, now: NOW });
    expect(d.eeoc_available).toBe(true);
    expect(d.rate_limit).toEqual({ limit: 50, remaining: 49, reset: null });
  });
});
