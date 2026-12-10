import { processWebhookDelivery } from '../../../supabase/functions/_shared/webhookDelivery';

function createLedger(initial?: Record<string, unknown>) {
  let row = initial ? { ...initial } : null;
  const writes: Array<Record<string, unknown>> = [];
  const client = {
    from: jest.fn(() => {
      let update: Record<string, unknown> | undefined;
      const filters: Array<[string, unknown]> = [];
      const query: any = {
        insert: async (value: Record<string, unknown>) => {
          if (row) return { error: { code: '23505' } };
          row = { ...value };
          return { error: null };
        },
        update: (value: Record<string, unknown>) => { update = value; return query; },
        eq: (key: string, value: unknown) => { filters.push([key, value]); return query; },
        select: () => query,
        maybeSingle: async () => ({ data: row, error: null }),
        then: (resolve: (value: unknown) => void) => {
          const matches = row && filters.every(([key, value]) => row![key] === value);
          if (matches && update) {
            row = { ...row, ...update };
            writes.push(update);
          }
          return Promise.resolve({ data: matches ? [row] : [], error: null }).then(resolve);
        },
      };
      return query;
    }),
  };
  return { client, writes, getRow: () => row };
}

function run(ledger: ReturnType<typeof createLedger>, apply: () => Promise<void>) {
  return processWebhookDelivery(ledger.client as any, 'org-1', 'delivery-1', 'hire_candidate', {}, 'signature', apply);
}

describe('webhook delivery retries', () => {
  it('acknowledges a successful event and deduplicates the completed delivery', async () => {
    const ledger = createLedger();
    const apply = jest.fn().mockResolvedValue(undefined);
    expect((await run(ledger, apply)).status).toBe(200);
    expect((await run(ledger, apply)).body.dedupe).toBe('duplicate');
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('returns a retryable response after failure and applies the next attempt', async () => {
    const ledger = createLedger();
    const apply = jest.fn().mockRejectedValueOnce(new Error('Database unavailable')).mockResolvedValueOnce(undefined);
    expect((await run(ledger, apply)).status).toBe(503);
    expect(ledger.getRow()?.status).toBe('failed');
    expect((await run(ledger, apply)).status).toBe(200);
    expect(ledger.getRow()?.status).toBe('processed');
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it('does not process the same active delivery concurrently', async () => {
    const ledger = createLedger({
      organization_id: 'org-1', delivery_id: 'delivery-1', status: 'received', received_at: new Date().toISOString(),
    });
    const apply = jest.fn();
    expect((await run(ledger, apply)).status).toBe(503);
    expect(apply).not.toHaveBeenCalled();
  });

  it.each(['received', 'invalid_signature'])('recovers an abandoned %s delivery', async status => {
    const ledger = createLedger({
      organization_id: 'org-1', delivery_id: 'delivery-1', status, received_at: '2020-01-01T00:00:00Z',
    });
    const apply = jest.fn().mockResolvedValue(undefined);
    expect((await run(ledger, apply)).status).toBe(200);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(ledger.getRow()?.signature_ok).toBe(true);
  });
});
