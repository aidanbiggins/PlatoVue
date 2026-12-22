import { trackEvent } from '../../../services/analyticsService';
import React from 'react';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { GreenhouseIntegrationSettings } from '../GreenhouseIntegrationSettings';
import { DashboardContext } from '../../../hooks/dashboardContextObject';
import { SETTINGS_ARTICLES } from '../../../help/guides/settings';

// Shared mutable state for the Supabase stub. It lives on globalThis and is
// reached through hoisted function declarations so the jest.mock factories
// (which run at import time, before module-level `let`s are initialised) can
// use it, and so CRA's `resetMocks: true` cannot clear it.
function mockGhState(): {
  queries: Array<{ table: string; cols: string; eqs: Array<[string, unknown]>; update: Record<string, unknown> | null }>;
  updateResult: { data: unknown[] | null; error: { message: string } | null };
  /** False: a new org, nothing discovered and no integration row. */
  connected: boolean;
  /** The server's example-data flag (organizations.example_data_at, migration 133); null: it cannot answer (before 133). */
  example: boolean | null;
} {
  const g = globalThis as unknown as { __ghTestState?: ReturnType<typeof mockGhState> };
  if (!g.__ghTestState) {
    g.__ghTestState = { queries: [], updateResult: { data: [{ id: 'integration-1' }], error: null }, connected: true, example: null };
  }
  return g.__ghTestState;
}

function mockGhSelectData(table: string, cols: string): unknown {
  if (table === 'organizations' && cols.includes('example_data_at')) {
    const example = mockGhState().example;
    return example === null ? null : { example_data_at: example ? '2026-12-20T10:00:00Z' : null };
  }
  if (!mockGhState().connected && (table === 'gh_tenant_fingerprint' || table === 'gh_integrations')) return null;
  if (table === 'gh_tenant_fingerprint') {
    if (cols.trim() === 'discovered_payload') {
      return { discovered_payload: { custom_fields: { job: [] }, sources: [], eeoc_available: false } };
    }
    return {
      schema_hash: 'hash-1',
      offices_count: 2,
      departments_count: 3,
      users_count: 4,
      active_jobs_count: 5,
      archived_jobs_count: 6,
      discovered_payload: { custom_fields: { candidate: [], application: [], job: [], offer: [] }, sources: [], eeoc_available: true },
    };
  }
  if (table === 'gh_integrations') {
    if (cols.includes('v3_client_id')) return { v3_client_id: 'client-abc', v3_sub_user_id: null, v3_validated_at: '2026-10-02T12:00:00Z' };
    return cols.includes('field_mapping') ? { field_mapping: {} } : { req_number_source: 'auto' };
  }
  if (table === 'requisitions') return [{ business_unit: 'Engineering', raw_data: { offices: ['San Francisco'] } }];
  if (table === 'gh_interview_names') {
    return [{ name: 'final interview', canonical_stage: 'ONSITE', seen_count: 5, override_stage: null, override_set: false }];
  }
  if (table === 'gh_stage_mapping') return [];
  return null;
}

function mockGhBuilder(table: string): Record<string, unknown> {
  const st = { table, cols: '', eqs: [] as Array<[string, unknown]>, update: null as Record<string, unknown> | null };
  const settle = (single: boolean) => {
    mockGhState().queries.push({ table: st.table, cols: st.cols, eqs: st.eqs, update: st.update });
    if (st.update) return mockGhState().updateResult;
    const data = mockGhSelectData(st.table, st.cols);
    if (single) return { data: data ?? null, error: null };
    return { data: Array.isArray(data) ? data : [], error: null, count: 7 };
  };
  const api: Record<string, unknown> = {
    select: (cols: string) => { st.cols = cols ?? ''; return api; },
    eq: (col: string, val: unknown) => { st.eqs.push([col, val]); return api; },
    order: () => api,
    limit: () => api,
    not: () => api,
    in: () => api,
    like: () => api,
    update: (payload: Record<string, unknown>) => { st.update = payload; return api; },
    maybeSingle: () => Promise.resolve(settle(true)),
    then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => Promise.resolve(settle(false)).then(ok, err),
  };
  return api;
}

jest.mock('../../../../lib/supabase', () => ({
  supabase: {
    from: (table: string) => mockGhBuilder(table),
    auth: { getSession: () => Promise.resolve({ data: { session: { access_token: 'jwt' } } }) },
  },
}));

// Closure variable so resetMocks doesn't lose the reference.
let mockUserRole: string = 'admin';
jest.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ currentOrg: { id: 'org-from-auth' }, userRole: mockUserRole }),
}));

// Desktop unless a phone test says otherwise (jsdom has no matchMedia).
let mockPhone = false;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone }));

jest.mock('../../../services/analyticsService', () => ({ trackEvent: jest.fn() }));
jest.mock('../../../services/dataCache', () => ({ invalidateCache: () => Promise.resolve() }));
const mockSync = { connected: true, inProgress: false, active: null, lastCompletedAt: null as Date | null, newDataSince: () => false, resources: [], lastError: null as string | null };
jest.mock('../../../hooks/useAtsSyncStatus', () => ({ RESOURCE_LABEL: {}, ATS_INTEGRATION_CHANGED_EVENT: 'platovue:ats-integration-changed', useAtsSyncStatus: () => mockSync }));

const gh = () => mockGhState();

beforeEach(() => {
  mockUserRole = 'admin';
  gh().queries = [];
  gh().updateResult = { data: [{ id: 'integration-1' }], error: null };
  gh().connected = true;
  gh().example = null;
  // A stale org id in localStorage must never be what the component queries.
  jest.spyOn(Storage.prototype, 'getItem').mockImplementation(
    (key: string) => (key === 'current_org_id' ? 'stale-org-from-localstorage' : null),
  );
});

async function renderDiscovered() {
  render(<GreenhouseIntegrationSettings />);
  await waitFor(() => expect(screen.getByRole('region', { name: 'Sync status' })).toBeTruthy());
}

const updatesTo = (table: string) => gh().queries.filter((q) => q.table === table && q.update !== null);

/**
 * Picks a value from the shared controls-kit Select, which is a combobox
 * trigger plus a listbox popover rather than a native <select>.
 */
async function chooseOption(labelText: string, optionLabel: string) {
  fireEvent.click(await screen.findByLabelText(labelText));
  const listbox = await screen.findByRole('listbox');
  fireEvent.click(within(listbox).getByText(optionLabel));
}

describe('GreenhouseIntegrationSettings', () => {
  it('scopes every query to the org from auth, not localStorage', async () => {
    await renderDiscovered();
    await waitFor(() => expect(gh().queries.length).toBeGreaterThan(3));
    const orgFilters = gh().queries.flatMap((q) => q.eqs).filter(([col]) => col === 'organization_id');
    expect(orgFilters.length).toBeGreaterThan(0);
    expect(orgFilters.every(([, val]) => val === 'org-from-auth')).toBe(true);
  });

  it('bumps updated_at when saving the requisition number source', async () => {
    await renderDiscovered();
    await chooseOption('Source field', 'Requisition ID');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updatesTo('gh_integrations').length).toBe(1));
    const payload = updatesTo('gh_integrations')[0].update as Record<string, unknown>;
    expect(payload.req_number_source).toBe('requisition_id');
    // Without updated_at the backfill never sees a settings change, so the
    // promised full jobs re-pull on the next sync never runs.
    expect(typeof payload.updated_at).toBe('string');
    expect(Number.isNaN(Date.parse(payload.updated_at as string))).toBe(false);
    await waitFor(() => expect(screen.getByText(/Saved\. Applies on the next sync/)).toBeTruthy());
  });

  it('bumps updated_at when saving the field mapping', async () => {
    await renderDiscovered();
    await chooseOption('Function source', 'Office');
    fireEvent.click(screen.getByRole('button', { name: 'Save field mapping' }));

    await waitFor(() => expect(updatesTo('gh_integrations').length).toBe(1));
    const payload = updatesTo('gh_integrations')[0].update as Record<string, unknown>;
    expect(payload).toHaveProperty('field_mapping');
    expect(typeof payload.updated_at).toBe('string');
  });

  it('treats an RLS-rejected write (zero rows, no error) as a failure', async () => {
    gh().updateResult = { data: [], error: null };
    await renderDiscovered();
    await chooseOption('Source field', 'Requisition ID');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(screen.getByText(/Only org admins can change integration settings/)).toBeTruthy());
    expect(screen.queryByText(/Saved\. Applies on the next sync/)).toBeNull();
  });

  it('treats an RLS-rejected interview pin as a failure', async () => {
    gh().updateResult = { data: [], error: null };
    await renderDiscovered();
    const pin = await screen.findByLabelText('Stage for final interview');
    fireEvent.change(pin, { target: { value: 'FINAL' } });

    await waitFor(() => expect(screen.getByText(/Only org admins can change interview mappings/)).toBeTruthy());
    expect(screen.queryByText('Pins changed. Rebuild to apply.')).toBeNull();
  });

  it('disables the save controls for a non-admin member', async () => {
    mockUserRole = 'member';
    await renderDiscovered();
    // Nothing can be edited, so no save bar is offered.
    expect((await screen.findByLabelText('Source field')).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save field mapping' })).toBeNull();
    expect(screen.getByLabelText('Function source').hasAttribute('disabled')).toBe(true);
    expect((await screen.findByLabelText('Stage for final interview')).hasAttribute('disabled')).toBe(true);
    expect((await screen.findByRole('button', { name: 'Save and test' })).hasAttribute('disabled')).toBe(true);
  });
});

describe('one way to start a sync, and one section per setting (settings-14)', () => {
  it('has no second primary Start sync / Sync new changes button beside the status strip', async () => {
    await renderDiscovered();
    expect(screen.queryByRole('button', { name: 'Start sync' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sync new changes' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Sync now' })).toHaveLength(1);
  });

  it('starts the sync from the strip and offers Cancel there while it runs', async () => {
    let finish: (v: unknown) => void = () => {};
    process.env.REACT_APP_SUPABASE_URL = 'https://project.supabase.co';
    const fetchStub = jest.fn(() => new Promise((resolve) => { finish = resolve; }));
    global.fetch = fetchStub as unknown as typeof fetch;
    await renderDiscovered();
    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    const status = screen.getByRole('region', { name: 'Sync status' });
    expect(await within(status).findByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(within(status).getByRole('button', { name: /Syncing/ }).hasAttribute('disabled')).toBe(true);
    finish({ ok: true, status: 200, json: () => Promise.resolve({ report: { jobs: { rows_persisted: 1, status: 'completed' } } }) });
    await waitFor(() => expect(within(status).queryByRole('button', { name: 'Cancel' })).toBeNull());
  });

  it('gives candidate names, requisition number, field mapping and interview names their own sections', async () => {
    await renderDiscovered();
    for (const name of ['Candidate names', 'Requisition number', 'Field mapping', 'Interview names']) {
      expect(await screen.findByRole('heading', { name })).toBeTruthy();
    }
    // The ingest switch is a switch row: label and hint beside it.
    expect(screen.getByRole('switch', { name: 'Ingest candidate names' })).toBeTruthy();
  });

  it('says what Interview names changes and where counts are set instead; the help says which wins', async () => {
    await renderDiscovered();
    expect(await screen.findByText(/A pin sets the funnel stage an interview enters candidates into/)).toBeTruthy();
    expect(screen.getByText(/Counts and hours follow Settings › Interview steps/)).toBeTruthy();
    const article = SETTINGS_ARTICLES.find(a => a.id === 'settings-greenhouse-integration');
    const help = (article?.sections ?? []).flatMap(s => [...(s.paragraphs ?? []), ...(s.bullets ?? [])]).join('\n');
    expect(help).toMatch(/an Interview steps answer wins over a pin/);
  });
});

describe('connected status (settings-13)', () => {
  afterEach(() => { mockSync.lastError = null; mockSync.lastCompletedAt = null; });

  it('opens on the sync: last sync, the 10-minute schedule, the last error and Sync now; the tenant counts fold away', async () => {
    mockSync.lastCompletedAt = new Date(Date.now() - 12 * 60_000);
    mockSync.lastError = 'Harvest rate limit reached';
    await renderDiscovered();
    const status = screen.getByRole('region', { name: 'Sync status' });
    expect(within(status).getByText('Connected')).toBeTruthy();
    expect(status.textContent).toContain('Last sync 12m ago');
    expect(status.textContent).toContain('syncs on its own every 10 minutes');
    expect(within(status).getByText('Last error: Harvest rate limit reached')).toBeTruthy();
    expect(within(status).getByRole('button', { name: 'Sync now' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'What PlatoVue found in Greenhouse' }).getAttribute('aria-expanded')).toBe('false');
  });
});

describe('Harvest v3 (OAuth) credential', () => {
  const originalFetch = global.fetch;
  const originalUrl = process.env.REACT_APP_SUPABASE_URL;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    process.env.REACT_APP_SUPABASE_URL = 'https://project.supabase.co';
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });
  afterEach(() => {
    global.fetch = originalFetch;
    process.env.REACT_APP_SUPABASE_URL = originalUrl;
  });

  const reply = (status: number, body: unknown) => Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(body) });

  it('shows the stored credential without its secret', async () => {
    await renderDiscovered();
    const section = await screen.findByTestId('harvest-v3-credentials');
    await waitFor(() => expect(within(section).getByTestId('harvest-v3-status').textContent).toMatch(/^Connected · tested /));
    expect((within(section).getByLabelText('Client ID') as HTMLInputElement).value).toBe('client-abc');
    const secret = within(section).getByLabelText('Client secret') as HTMLInputElement;
    expect(secret.type).toBe('password');
    expect(secret.value).toBe('');
  });

  it('sends the credential to the v3 test, clears the secret and shows the offers warning', async () => {
    fetchMock.mockImplementation(() => reply(200, { ok: true, version: 'v3', v3_validated_at: '2026-10-04T09:00:00Z', offers_visible: false, warning: 'Connected, but Greenhouse returned no offers.' }));
    await renderDiscovered();
    const section = await screen.findByTestId('harvest-v3-credentials');
    await waitFor(() => expect((within(section).getByLabelText('Client ID') as HTMLInputElement).value).toBe('client-abc'));
    fireEvent.change(within(section).getByLabelText('Client secret'), { target: { value: 'the-secret' } });
    fireEvent.change(within(section).getByLabelText('Greenhouse user ID (optional)'), { target: { value: '42' } });
    fireEvent.click(within(section).getByRole('button', { name: 'Save and test' }));

    await waitFor(() => expect(within(section).getByText('Connected, but Greenhouse returned no offers.')).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://project.supabase.co/functions/v1/greenhouse-validate-key');
    expect(JSON.parse(init.body)).toEqual({ organization_id: 'org-from-auth', v3: { client_id: 'client-abc', client_secret: 'the-secret', sub_user_id: '42' } });
    expect((within(section).getByLabelText('Client secret') as HTMLInputElement).value).toBe('');
  });

  it('shows the reason a test failed', async () => {
    fetchMock.mockImplementation(() => reply(400, { ok: false, reason: 'unauthorized', message: 'Greenhouse did not accept this Client ID and secret. Check both and try again.' }));
    await renderDiscovered();
    const section = await screen.findByTestId('harvest-v3-credentials');
    await waitFor(() => expect((within(section).getByLabelText('Client ID') as HTMLInputElement).value).toBe('client-abc'));
    fireEvent.change(within(section).getByLabelText('Client secret'), { target: { value: 'wrong' } });
    fireEvent.click(within(section).getByRole('button', { name: 'Save and test' }));
    await waitFor(() => expect(within(section).getByText(/did not accept this Client ID and secret/)).toBeTruthy());
  });

  it('checks the user id before calling the server', async () => {
    await renderDiscovered();
    const section = await screen.findByTestId('harvest-v3-credentials');
    await waitFor(() => expect((within(section).getByLabelText('Client ID') as HTMLInputElement).value).toBe('client-abc'));
    fireEvent.change(within(section).getByLabelText('Client secret'), { target: { value: 'the-secret' } });
    fireEvent.change(within(section).getByLabelText('Greenhouse user ID (optional)'), { target: { value: 'jane' } });
    fireEvent.click(within(section).getByRole('button', { name: 'Save and test' }));
    expect(await within(section).findByText('The Greenhouse user ID must be a number.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Connect Greenhouse (Harvest v3 only)', () => {
  const originalFetch = global.fetch;
  const originalUrl = process.env.REACT_APP_SUPABASE_URL;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    process.env.REACT_APP_SUPABASE_URL = 'https://project.supabase.co';
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    gh().connected = false;
  });
  afterEach(() => {
    global.fetch = originalFetch;
    process.env.REACT_APP_SUPABASE_URL = originalUrl;
  });

  const reply = (status: number, body: unknown) => Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(body) });
  const SUMMARY = {
    offices: 1, departments: 2, users: 3, active_jobs: 4, archived_jobs: 5, stages_sampled: 6,
    custom_fields: { candidate: 0, application: 0, job: 0, offer: 0 }, sources: 7, eeoc_available: false,
  };
  const calledFunctions = () => fetchMock.mock.calls.map(([url]) => String(url).split('/').pop());

  async function fillAndConnect() {
    const form = await screen.findByTestId('harvest-v3-connect');
    fireEvent.change(within(form).getByLabelText('Client ID'), { target: { value: 'client-new' } });
    fireEvent.change(within(form).getByLabelText('Client secret'), { target: { value: 'the-secret' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Connect' }));
  }

  it('shows a new org the v3 credential form as the way in, with no v1 key field', async () => {
    render(<GreenhouseIntegrationSettings />);
    const form = await screen.findByTestId('harvest-v3-connect');
    expect(within(form).getByLabelText('Client ID')).toBeTruthy();
    expect(within(form).getByLabelText('Client secret')).toBeTruthy();
    expect(within(form).getByRole('button', { name: 'Connect' }).hasAttribute('disabled')).toBe(false);
    expect(screen.queryByLabelText('Harvest API key')).toBeNull();
    expect(screen.queryByText('Harvest API key (legacy v1)')).toBeNull();
    // The manage section belongs to a connected org.
    expect(screen.queryByTestId('harvest-v3-credentials')).toBeNull();
  });

  it('connects, discovers the tenant, clears the secret and starts the first sync on its own', async () => {
    const changed = jest.fn();
    window.addEventListener('platovue:ats-integration-changed', changed);
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/greenhouse-validate-key')) return reply(200, { ok: true, version: 'v3', created: true, v3_validated_at: '2026-10-07T09:00:00Z', offers_visible: true, warning: null });
      if (url.endsWith('/greenhouse-discover')) return reply(200, { ok: true, summary: SUMMARY, schema_hash: 'hash-new' });
      if (url.endsWith('/greenhouse-backfill')) return reply(200, { report: { jobs: { rows_persisted: 4, status: 'completed' } } });
      return reply(404, {});
    });
    render(<GreenhouseIntegrationSettings />);
    await fillAndConnect();

    await waitFor(() => expect(screen.getByRole('region', { name: 'Sync status' })).toBeTruthy());
    await waitFor(() => expect(calledFunctions()).toEqual(['greenhouse-validate-key', 'greenhouse-discover', 'greenhouse-backfill']));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      organization_id: 'org-from-auth',
      v3: { client_id: 'client-new', client_secret: 'the-secret', sub_user_id: null },
    });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ organization_id: 'org-from-auth' });
    await waitFor(() => expect(screen.getByText('Backfill complete')).toBeTruthy());
    expect(screen.queryByTestId('harvest-v3-connect')).toBeNull();
    const manage = screen.getByTestId('harvest-v3-credentials');
    expect((within(manage).getByLabelText('Client secret') as HTMLInputElement).value).toBe('');
    expect(changed).toHaveBeenCalled();
    window.removeEventListener('platovue:ats-integration-changed', changed);
  });

  it('keeps the offers warning on screen after a connect that cannot see offers, and does not auto-sync a replaced credential', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/greenhouse-validate-key')) return reply(200, { ok: true, version: 'v3', created: false, offers_visible: false, warning: 'Connected, but Greenhouse returned no offers.' });
      if (url.endsWith('/greenhouse-discover')) return reply(200, { ok: true, summary: SUMMARY, schema_hash: 'hash-new' });
      return reply(404, {});
    });
    render(<GreenhouseIntegrationSettings />);
    await fillAndConnect();
    await waitFor(() => expect(screen.getByRole('region', { name: 'Sync status' })).toBeTruthy());
    expect(screen.getByText('Connected, but Greenhouse returned no offers.')).toBeTruthy();
    expect(calledFunctions()).toEqual(['greenhouse-validate-key', 'greenhouse-discover']);
  });

  describe('the first connection goes to the waiting screen (item 2, slice 5)', () => {
    const handOffs: unknown[] = [];
    const take = (event: Event) => { event.preventDefault(); handOffs.push((event as CustomEvent).detail); };
    beforeEach(() => { handOffs.length = 0; window.addEventListener('platovue:gh-first-sync', take); });
    afterEach(() => window.removeEventListener('platovue:gh-first-sync', take));
    const connectReplies = (created: boolean, warning: string | null = null) => (url: string) => {
      if (url.endsWith('/greenhouse-validate-key')) return reply(200, { ok: true, version: 'v3', created, v3_validated_at: '2026-12-21T09:00:00Z', offers_visible: !warning, warning });
      if (url.endsWith('/greenhouse-discover')) return reply(200, { ok: true, summary: SUMMARY, schema_hash: 'hash-new' });
      if (url.endsWith('/greenhouse-backfill')) return reply(200, { report: { jobs: { rows_persisted: 4, status: 'completed' } } });
      return reply(404, {});
    };

    it('hands a new connection in an empty workspace to the app shell, with its warning, and does not pull from Settings', async () => {
      fetchMock.mockImplementation(connectReplies(true, 'Connected, but Greenhouse returned no offers.'));
      render(<GreenhouseIntegrationSettings />);
      await fillAndConnect();
      await waitFor(() => expect(handOffs).toEqual([{ orgId: 'org-from-auth', warning: 'Connected, but Greenhouse returned no offers.' }]));
      await waitFor(() => expect(screen.getByRole('region', { name: 'Sync status' })).toBeTruthy());
      expect(calledFunctions()).toEqual(['greenhouse-validate-key', 'greenhouse-discover']);
    });

    it('keeps a replaced credential on Settings', async () => {
      fetchMock.mockImplementation(connectReplies(false));
      render(<GreenhouseIntegrationSettings />);
      await fillAndConnect();
      await waitFor(() => expect(screen.getByRole('region', { name: 'Sync status' })).toBeTruthy());
      expect(handOffs).toEqual([]);
    });

    it('keeps a workspace this browser holds rows for on Settings, and pulls from there as before', async () => {
      fetchMock.mockImplementation(connectReplies(true));
      const value = { state: { dataStore: { importSource: 'csv', requisitions: [{ req_id: 'r1' }] } }, clearPersistedData: jest.fn() } as unknown as React.ContextType<typeof DashboardContext>;
      render(<DashboardContext.Provider value={value}><GreenhouseIntegrationSettings /></DashboardContext.Provider>);
      await fillAndConnect();
      await waitFor(() => expect(calledFunctions()).toEqual(['greenhouse-validate-key', 'greenhouse-discover', 'greenhouse-backfill']));
      expect(handOffs).toEqual([]);
    });

    it('pulls from Settings as before when nothing takes the hand-off', async () => {
      window.removeEventListener('platovue:gh-first-sync', take);
      fetchMock.mockImplementation(connectReplies(true));
      render(<GreenhouseIntegrationSettings />);
      await fillAndConnect();
      await waitFor(() => expect(calledFunctions()).toEqual(['greenhouse-validate-key', 'greenhouse-discover', 'greenhouse-backfill']));
    });
  });

  it('records gh_connect_started and _succeeded, with no credential or message in the properties', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/greenhouse-validate-key')) return reply(200, { ok: true, version: 'v3', created: true, v3_validated_at: '2026-10-07T09:00:00Z', warning: null });
      if (url.endsWith('/greenhouse-discover')) return reply(200, { ok: true, summary: SUMMARY, schema_hash: 'h' });
      return reply(200, { report: {} });
    });
    render(<GreenhouseIntegrationSettings />);
    await fillAndConnect();
    await waitFor(() => expect(trackEvent).toHaveBeenCalledWith('gh_connect_succeeded', { credential: 'v3_oauth' }));
    expect(trackEvent).toHaveBeenCalledWith('gh_connect_started', { credential: 'v3_oauth' });
    expect(JSON.stringify((trackEvent as jest.Mock).mock.calls)).not.toMatch(/client-new|the-secret/);
  });

  it('records gh_connect_failed with the error class only', async () => {
    fetchMock.mockImplementation(() => reply(409, { ok: false, reason: 'org_has_data', message: 'This workspace already holds imported or sample data.' }));
    render(<GreenhouseIntegrationSettings />);
    await fillAndConnect();
    await screen.findByText('This workspace already holds imported or sample data.');
    expect(trackEvent).toHaveBeenCalledWith('gh_connect_failed', { credential: 'v3_oauth', error_class: 'http_409' });
    expect(JSON.stringify((trackEvent as jest.Mock).mock.calls)).not.toMatch(/workspace already/);
  });

  it('shows why a connect failed and never calls discover', async () => {
    fetchMock.mockImplementation(() => reply(409, { ok: false, reason: 'org_has_data', message: 'This workspace already holds imported or sample data.' }));
    render(<GreenhouseIntegrationSettings />);
    await fillAndConnect();
    expect(await screen.findByText('This workspace already holds imported or sample data.')).toBeTruthy();
    expect(calledFunctions()).toEqual(['greenhouse-validate-key']);
    expect(screen.queryByRole('region', { name: 'Sync status' })).toBeNull();
  });

  // The first-run default loads example data into the workspace, and the
  // server refuses a new connection beside any rows. Connect removes example
  // data first and says so; the customer's own file data is never cleared here.
  function renderWithData(importSource: 'demo' | 'csv', clearPersistedData: jest.Mock) {
    const value = { state: { dataStore: { importSource } }, clearPersistedData } as unknown as React.ContextType<typeof DashboardContext>;
    render(<DashboardContext.Provider value={value}><GreenhouseIntegrationSettings /></DashboardContext.Provider>);
  }
  async function fillAndPress(name: string) {
    const form = await screen.findByTestId('harvest-v3-connect');
    fireEvent.change(within(form).getByLabelText('Client ID'), { target: { value: 'client-new' } });
    fireEvent.change(within(form).getByLabelText('Client secret'), { target: { value: 'the-secret' } });
    fireEvent.click(within(form).getByRole('button', { name }));
  }

  it('on example data, says connecting removes it, removes it first, then connects', async () => {
    const order: string[] = [];
    const clear = jest.fn(() => { order.push('clear'); return Promise.resolve({ success: true }); });
    fetchMock.mockImplementation((url: string) => {
      order.push(String(url).split('/').pop() ?? '');
      if (url.endsWith('/greenhouse-validate-key')) return reply(200, { ok: true, version: 'v3', created: true, v3_validated_at: '2026-10-19T09:00:00Z', offers_visible: true, warning: null });
      if (url.endsWith('/greenhouse-discover')) return reply(200, { ok: true, summary: SUMMARY, schema_hash: 'hash-new' });
      if (url.endsWith('/greenhouse-backfill')) return reply(200, { report: { jobs: { rows_persisted: 4, status: 'completed' } } });
      return reply(404, {});
    });
    renderWithData('demo', clear);
    expect((await screen.findByText(/This workspace is showing example data\. Connecting removes it first/))).toBeTruthy();
    await fillAndPress('Remove example data and connect');
    await waitFor(() => expect(screen.getByRole('region', { name: 'Sync status' })).toBeTruthy());
    expect(clear).toHaveBeenCalledTimes(1);
    expect(order.slice(0, 2)).toEqual(['clear', 'greenhouse-validate-key']);
  });

  it('on example data, once Connect has removed it, the first pull still goes to the waiting screen', async () => {
    const handOffs: unknown[] = [];
    const take = (event: Event) => { event.preventDefault(); handOffs.push((event as CustomEvent).detail); };
    window.addEventListener('platovue:gh-first-sync', take);
    try {
      fetchMock.mockImplementation((url: string) => {
        if (url.endsWith('/greenhouse-validate-key')) return reply(200, { ok: true, version: 'v3', created: true, v3_validated_at: '2026-12-21T09:00:00Z', offers_visible: true, warning: null });
        if (url.endsWith('/greenhouse-discover')) return reply(200, { ok: true, summary: SUMMARY, schema_hash: 'hash-new' });
        if (url.endsWith('/greenhouse-backfill')) return reply(200, { report: { jobs: { rows_persisted: 4, status: 'completed' } } });
        return reply(404, {});
      });
      // The provider as the app has it: the example rows are held until the clear empties the store.
      function Provider() {
        const [requisitions, setRequisitions] = React.useState<unknown[]>([{ req_id: 'example-1' }]);
        const value = {
          state: { dataStore: { importSource: requisitions.length ? 'demo' : null, requisitions } },
          // RESET empties the store, then the clear waits on the server (useDataLifecycle), so the page re-renders before the connect goes on.
          clearPersistedData: async () => { setRequisitions([]); await new Promise((done) => setTimeout(done, 0)); return { success: true }; },
        } as unknown as React.ContextType<typeof DashboardContext>;
        return <DashboardContext.Provider value={value}><GreenhouseIntegrationSettings /></DashboardContext.Provider>;
      }
      render(<Provider />);
      await fillAndPress('Remove example data and connect');
      await waitFor(() => expect(handOffs).toEqual([{ orgId: 'org-from-auth', warning: null }]));
      await waitFor(() => expect(screen.getByRole('region', { name: 'Sync status' })).toBeTruthy());
      expect(calledFunctions()).toEqual(['greenhouse-validate-key', 'greenhouse-discover']);
    } finally {
      window.removeEventListener('platovue:gh-first-sync', take);
    }
  });

  it('in a browser that never loaded the example data, the server\'s flag still has it removed first', async () => {
    const order: string[] = [];
    const clear = jest.fn(() => { order.push('clear'); return Promise.resolve({ success: true }); });
    fetchMock.mockImplementation((url: string) => {
      order.push(String(url).split('/').pop() ?? '');
      if (url.endsWith('/greenhouse-validate-key')) return reply(200, { ok: true, version: 'v3', created: true, v3_validated_at: '2026-10-19T09:00:00Z', offers_visible: true, warning: null });
      if (url.endsWith('/greenhouse-discover')) return reply(200, { ok: true, summary: SUMMARY, schema_hash: 'hash-new' });
      if (url.endsWith('/greenhouse-backfill')) return reply(200, { report: {} });
      return reply(404, {});
    });
    gh().example = true;
    // Nothing in this browser says example data: no localStorage, and its rows have not loaded.
    const value = { state: { dataStore: { importSource: null } }, clearPersistedData: clear } as unknown as React.ContextType<typeof DashboardContext>;
    render(<DashboardContext.Provider value={value}><GreenhouseIntegrationSettings /></DashboardContext.Provider>);
    expect(await screen.findByText(/This workspace is showing example data\. Connecting removes it first/)).toBeTruthy();
    expect(gh().queries.some(q => q.table === 'organizations' && q.eqs.some(([col, val]) => col === 'id' && val === 'org-from-auth'))).toBe(true);
    await fillAndPress('Remove example data and connect');
    await waitFor(() => expect(order.slice(0, 2)).toEqual(['clear', 'greenhouse-validate-key']));
  });

  it('the server saying "no example data" wins over a browser that still remembers some: nothing is cleared', async () => {
    const clear = jest.fn();
    fetchMock.mockImplementation(() => reply(409, { ok: false, reason: 'org_has_data', message: 'This workspace already holds imported or sample data.' }));
    gh().example = false;
    // This browser loaded example data once; another browser has since cleared it and imported a file.
    const value = { state: { dataStore: { importSource: 'demo' } }, clearPersistedData: clear } as unknown as React.ContextType<typeof DashboardContext>;
    render(<DashboardContext.Provider value={value}><GreenhouseIntegrationSettings /></DashboardContext.Provider>);
    await waitFor(() => expect(screen.queryByText(/showing example data/)).toBeNull());
    await fillAndPress('Connect');
    expect(await screen.findByText('This workspace already holds imported or sample data.')).toBeTruthy();
    expect(clear).not.toHaveBeenCalled();
  });

  it('connects nothing when the example data cannot be removed', async () => {
    const clear = jest.fn(() => Promise.resolve({ success: false, error: 'An import or clear is already running. Please wait for it to finish.' }));
    renderWithData('demo', clear);
    await fillAndPress('Remove example data and connect');
    expect(await screen.findByText(/Could not remove the example data, so nothing was connected\. An import or clear is already running/)).toBeTruthy();
    expect(calledFunctions()).toEqual([]);
    expect(trackEvent).toHaveBeenCalledWith('gh_connect_failed', { credential: 'v3_oauth', error_class: 'example_clear' });
  });

  it('never clears data imported from a file: the server says why and nothing is removed', async () => {
    const clear = jest.fn();
    fetchMock.mockImplementation(() => reply(409, { ok: false, reason: 'org_has_data', message: 'This workspace already holds imported or sample data.' }));
    renderWithData('csv', clear);
    expect(screen.queryByText(/showing example data/)).toBeNull();
    await fillAndPress('Connect');
    expect(await screen.findByText('This workspace already holds imported or sample data.')).toBeTruthy();
    expect(clear).not.toHaveBeenCalled();
  });

  it('says the connection is not switched on yet when the server still asks for a v1 key first', async () => {
    fetchMock.mockImplementation(() => reply(409, { ok: false, reason: 'not_connected', message: 'Connect Greenhouse with the Harvest API key first, then add the v3 credential.' }));
    render(<GreenhouseIntegrationSettings />);
    await fillAndConnect();
    expect(await screen.findByText(/Harvest v3 credential alone is not switched on yet\. Import a CSV or Excel export for now/)).toBeTruthy();
    expect(screen.queryByText(/Harvest API key first/)).toBeNull();
    expect(calledFunctions()).toEqual(['greenhouse-validate-key']);
  });

  it('never offers a v1 key field, even to a connected org reconnecting', async () => {
    gh().connected = true;
    render(<GreenhouseIntegrationSettings />);
    await waitFor(() => expect(screen.getByRole('region', { name: 'Sync status' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Replace credential' }));
    expect(await screen.findByTestId('harvest-v3-connect')).toBeTruthy();
    expect(screen.queryByText('Harvest API key (legacy v1)')).toBeNull();
    expect(screen.queryByLabelText('Harvest API key')).toBeNull();
    expect(gh().queries.some((q) => q.cols.trim() === 'has_harvest_v1_key')).toBe(false);
  });

  it('lets a non-admin see the form but not connect', async () => {
    mockUserRole = 'member';
    render(<GreenhouseIntegrationSettings />);
    const form = await screen.findByTestId('harvest-v3-connect');
    expect(within(form).getByRole('button', { name: 'Connect' }).hasAttribute('disabled')).toBe(true);
    expect((within(form).getByLabelText('Client secret') as HTMLInputElement).disabled).toBe(true);
    expect(within(form).getByText('Only an organization admin can change the Greenhouse connection.')).toBeTruthy();
  });
});

describe('on a phone', () => {
  beforeEach(() => { mockPhone = true; });
  afterEach(() => { mockPhone = false; });

  it('keeps Replace credential in the connection card\'s ⋯, and the sync status stays first', async () => {
    await renderDiscovered();
    expect(screen.queryByRole('button', { name: 'Replace credential' })).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Sync status' })).getByRole('button', { name: 'Sync now' })).toBeTruthy();
    // How the sync works is the help's job; how it is doing stays.
    expect(screen.queryByText(/The first run backfills everything/)).toBeNull();
    fireEvent.keyDown(screen.getByRole('button', { name: 'More for Harvest connection' }), { key: 'ArrowDown' });
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Replace credential…' }));
    const form = await screen.findByTestId('harvest-v3-connect');
    // The ⋯ went with the connected view: focus goes to the form it opened, not the page.
    await waitFor(() => expect(document.activeElement).toBe(within(form).getByLabelText('Client ID')));
  });
});
