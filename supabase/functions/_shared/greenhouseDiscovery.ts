// greenhouse-discover's reads, from Harvest v3 behind one interface.
//
// Discovery lists the tenant's offices, departments, users, open jobs and
// jobs closed in the last 24 months, the stages of up to 50 of those jobs,
// custom-field definitions (candidate, application, job, offer), sources,
// and whether EEOC data is readable. greenhouse-discover persists counts, the
// stage taxonomy, the custom fields and the sources (gh_tenant_fingerprint)
// and seeds gh_stage_mapping; the Settings card shows the counts and the
// field-mapping editor reads the job custom fields (name, name_key, active,
// value_type, custom_field_options[].name).
//
// v3 (the org's OAuth credential) returns, through the adapters, the same
// object shapes Harvest v1 did before Greenhouse turned v1 keys off
// (October 2026), so the persisted fingerprint keeps its shape:
//
//   piece            v1 (retired)                         v3
//   offices          /offices                             /v3/offices (officesToV1)
//   departments      /departments                         /v3/departments (departmentsToV1)
//   users            /users                               /v3/users (userToV1). v3 hides service
//                                                         accounts, so the count can be lower.
//   open jobs        /jobs?status=open                    /v3/jobs?status=open
//   closed jobs      /jobs?status=closed&created_after=   /v3/jobs?status=closed&created_at=gte|
//   stages per job   /jobs/{id}/stages                    /v3/job_interview_stages?job_ids= (+ interviews)
//   custom fields    /custom_fields/{type} (active only)  /v3/custom_fields?field_type=&active=true,
//                                                         options from /v3/custom_field_options
//                                                         (active only). `offices` / `departments`
//                                                         (field visibility) live on sibling v3
//                                                         endpoints nothing here reads, so they are
//                                                         OMITTED, never sent as [] (which v1 used
//                                                         to mean "every office").
//   sources          /sources                             /v3/sources
//   EEOC readable    /eeoc?per_page=1: 200 yes, 403 no    /v3/eeoc?per_page=1&fields=id: same rule.
//                                                         Only the status is read, never a row.
//
// Every v3 call is a GET through greenhouseV3.ts. Deno runtime, no Deno-only
// imports: Jest runs this file (src/lib/__tests__/greenhouseDiscovery.test.ts).

import { HarvestError } from './greenhouse.ts';
import { harvestV3Fetch, type V3Session } from './greenhouseV3.ts';
import { fetchAllV3, fetchByParentIds } from './greenhouseV3Adapters/common.ts';
import { departmentsToV1, fetchV3Departments, fetchV3Offices, officesToV1 } from './greenhouseV3Adapters/orgStructure.ts';
import { fetchV3JobStagesForJob } from './greenhouseV3Adapters/jobStages.ts';
import { fetchV3SourcePages } from './greenhouseV3Adapters/sources.ts';
import { fetchV3UserPages } from './greenhouseV3Adapters/users.ts';

type Row = Record<string, unknown>;
export type RateLimit = { limit: number | null; remaining: number | null; reset: number | null };
export type CustomFieldType = 'candidate' | 'application' | 'job' | 'offer';
export const DISCOVERY_CUSTOM_FIELD_TYPES: readonly CustomFieldType[] = ['candidate', 'application', 'job', 'offer'];
/** Jobs whose stages discovery reads (the rest come with the backfill). */
export const DISCOVERY_STAGE_JOBS = 50;

export interface DiscoveryPayload {
  rate_limit: RateLimit | null;
  offices: Row[];
  departments: Row[];
  users: Row[];
  active_jobs: Array<Row & { id: number | string; name?: string }>;
  archived_jobs: Array<Row & { id: number | string; name?: string }>;
  stage_taxonomy: Array<{ job_id: string; job_name: string; stages: Row[] }>;
  custom_fields: Record<CustomFieldType, Row[]>;
  sources: Row[];
  eeoc_available: boolean;
}

/** Harvest v3's reads. */
export interface DiscoverySource {
  version: 'v3';
  offices(): Promise<Row[]>;
  departments(): Promise<Row[]>;
  users(): Promise<Row[]>;
  jobs(filter: { status: 'open' } | { status: 'closed'; createdAfter: string }): Promise<Array<Row & { id: number | string; name?: string }>>;
  jobStages(jobId: number | string): Promise<Row[]>;
  customFields(type: CustomFieldType): Promise<Row[]>;
  sources(): Promise<Row[]>;
  /** Whether EEOC data is readable: true on success, false on 403; other failures throw. */
  eeoc(): Promise<{ available: boolean; rateLimit: RateLimit | null }>;
}

/** The "last 24 months" window for closed jobs. */
export function archivedWindowStart(now: Date = new Date()): string {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - 24);
  return d.toISOString();
}

/**
 * Runs every read. Stage and custom-field reads fail per job / per type with a
 * log line (as before); the EEOC probe only when the org opted in. Any other
 * failure propagates (greenhouse-discover answers 401 / 502).
 */
export async function runDiscovery(source: DiscoverySource, opts: { eeocEnabled: boolean; now?: Date }): Promise<DiscoveryPayload> {
  const discovery: DiscoveryPayload = {
    rate_limit: null,
    offices: [],
    departments: [],
    users: [],
    active_jobs: [],
    archived_jobs: [],
    stage_taxonomy: [],
    custom_fields: { candidate: [], application: [], job: [], offer: [] },
    sources: [],
    eeoc_available: false,
  };
  discovery.offices = await source.offices();
  discovery.departments = await source.departments();
  discovery.users = await source.users();
  // Status filters are exclusive: two calls.
  discovery.active_jobs = await source.jobs({ status: 'open' });
  discovery.archived_jobs = await source.jobs({ status: 'closed', createdAfter: archivedWindowStart(opts.now) });

  for (const job of [...discovery.active_jobs, ...discovery.archived_jobs].slice(0, DISCOVERY_STAGE_JOBS)) {
    try {
      discovery.stage_taxonomy.push({ job_id: String(job.id), job_name: String(job.name ?? ''), stages: await source.jobStages(job.id) });
    } catch (err) {
      console.warn('[discover] stages fetch failed for job', job.id, err instanceof Error ? err.message : String(err));
    }
  }
  for (const type of DISCOVERY_CUSTOM_FIELD_TYPES) {
    try {
      discovery.custom_fields[type] = await source.customFields(type);
    } catch (err) {
      console.warn('[discover] custom_fields fetch failed for', type, err instanceof Error ? err.message : String(err));
    }
  }
  discovery.sources = await source.sources();

  if (opts.eeocEnabled) {
    try {
      const probe = await source.eeoc();
      discovery.eeoc_available = probe.available;
      discovery.rate_limit = probe.rateLimit;
    } catch (err) {
      console.warn('[discover] eeoc probe failed', err instanceof Error ? err.message : String(err));
    }
  }
  return discovery;
}

// ----- v3 --------------------------------------------------------------------

/** A /v3/custom_fields row (fields read). */
export interface V3CustomFieldDefinition {
  id: number;
  name?: string | null;
  active?: boolean | null;
  field_type?: string | null;
  sort_order?: number | null;
  value_type?: string | null;
  private?: boolean | null;
  required?: boolean | null;
  require_approval?: boolean | null;
  trigger_new_version?: boolean | null;
  name_key?: string | null;
  description?: string | null;
  expose_in_job_board_api?: boolean | null;
  api_only?: boolean | null;
  template_token_string?: string | null;
}

/** A /v3/custom_field_options row (fields read). */
export interface V3CustomFieldOption {
  id: number;
  custom_field_id?: number | null;
  name?: string | null;
  sort_order?: number | null;
  external_id?: string | null;
}

const SELECT_TYPES = new Set(['single_select', 'multi_select']);

/**
 * A v3 custom-field definition and its options as the v1 /custom_fields row:
 * sort_order → priority (field and options). v1's `offices` / `departments`
 * are not sent (see the file header).
 */
export function customFieldToV1(field: V3CustomFieldDefinition, options: readonly V3CustomFieldOption[]): Row {
  const ordered = [...options].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.id - b.id);
  return {
    id: field.id,
    name: field.name ?? null,
    active: field.active ?? null,
    field_type: field.field_type ?? null,
    priority: field.sort_order ?? null,
    value_type: field.value_type ?? null,
    private: field.private ?? null,
    required: field.required ?? null,
    require_approval: field.require_approval ?? null,
    trigger_new_version: field.trigger_new_version ?? null,
    name_key: field.name_key ?? null,
    description: field.description ?? null,
    expose_in_job_board_api: field.expose_in_job_board_api ?? null,
    api_only: field.api_only ?? null,
    template_token_string: field.template_token_string ?? null,
    custom_field_options: ordered.map((o) => ({ id: o.id, name: o.name ?? null, priority: o.sort_order ?? null, external_id: o.external_id ?? null })),
  };
}

/** The v3 reads, in v1 shapes. */
export function v3DiscoverySource(session: V3Session): DiscoverySource {
  return {
    version: 'v3',
    offices: async () => officesToV1(await fetchV3Offices(session)) as unknown as Row[],
    departments: async () => departmentsToV1(await fetchV3Departments(session)) as unknown as Row[],
    async users() {
      const out: Row[] = [];
      for await (const page of fetchV3UserPages(session)) out.push(...(page.rows as unknown as Row[]));
      return out;
    },
    jobs: async (filter) => (await fetchAllV3<Row>(session, '/v3/jobs', filter.status === 'open'
      ? { status: 'open' }
      : { status: 'closed', created_at: `gte|${filter.createdAfter}` })) as Array<Row & { id: number | string; name?: string }>,
    jobStages: async (jobId) => (await fetchV3JobStagesForJob(session, jobId)) as unknown as Row[],
    async customFields(type) {
      const fields = await fetchAllV3<V3CustomFieldDefinition>(session, '/v3/custom_fields', { field_type: type, active: true });
      const selectIds = fields.filter((f) => SELECT_TYPES.has(String(f.value_type ?? ''))).map((f) => f.id);
      const options = selectIds.length
        ? await fetchByParentIds<V3CustomFieldOption>(session, '/v3/custom_field_options', 'custom_field_ids', selectIds, { active: true })
        : [];
      const byField = new Map<number, V3CustomFieldOption[]>();
      for (const o of options) {
        if (o.custom_field_id == null) continue;
        byField.set(o.custom_field_id, [...(byField.get(o.custom_field_id) ?? []), o]);
      }
      return fields.map((f) => customFieldToV1(f, byField.get(f.id) ?? []));
    },
    async sources() {
      const out: Row[] = [];
      for await (const page of fetchV3SourcePages(session)) out.push(...(page.rows as unknown as Row[]));
      return out;
    },
    async eeoc() {
      try {
        // Ids only: EEOC rows are personal data and only the status matters here.
        const page = await harvestV3Fetch(session, { pathOrUrl: '/v3/eeoc', query: { per_page: 1, fields: 'id' }, maxRetries: 1 });
        return { available: true, rateLimit: page.rateLimit };
      } catch (err) {
        if (err instanceof HarvestError && err.status === 403) return { available: false, rateLimit: null };
        throw err;
      }
    },
  };
}
