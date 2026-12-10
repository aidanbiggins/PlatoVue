import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

export interface WebhookPayload {
  action?: string;
  payload?: Record<string, unknown>;
}

interface DeliveryResult {
  status: number;
  body: Record<string, unknown>;
}

const LEASE_MS = 5 * 60 * 1000;

export async function processWebhookDelivery(
  admin: SupabaseClient,
  organizationId: string,
  deliveryId: string,
  action: string,
  redactedPayload: unknown,
  signature: string | null,
  apply: () => Promise<void>,
): Promise<DeliveryResult> {
  const attemptAt = new Date().toISOString();
  const delivery = {
    organization_id: organizationId,
    delivery_id: deliveryId,
    event_action: action,
    signature_ok: true,
    signature_received: signature,
    payload: redactedPayload,
    status: 'received',
    received_at: attemptAt,
    processed_at: null,
    error: null,
  };
  const ledger = () => admin.from('gh_webhook_deliveries');
  const { error: insertError } = await ledger().insert(delivery);

  if (insertError) {
    if (insertError.code !== '23505') return { status: 503, body: { error: 'Could not record delivery' } };
    const { data: previous, error: readError } = await ledger()
      .select('status, received_at')
      .eq('organization_id', organizationId)
      .eq('delivery_id', deliveryId)
      .maybeSingle();
    if (readError || !previous) return { status: 503, body: { error: 'Could not check delivery' } };
    if (previous.status === 'processed') return { status: 200, body: { ok: true, dedupe: 'duplicate' } };
    if (previous.status === 'received' && Date.parse(previous.received_at) > Date.now() - LEASE_MS) {
      return { status: 503, body: { error: 'Delivery is still processing' } };
    }

    const { data: claimed, error: claimError } = await ledger()
      .update(delivery)
      .eq('organization_id', organizationId)
      .eq('delivery_id', deliveryId)
      .eq('status', previous.status)
      .eq('received_at', previous.received_at)
      .select('delivery_id');
    if (claimError || !claimed?.length) return { status: 503, body: { error: 'Delivery is being retried' } };
  }

  let status = 'processed';
  let message: string | null = null;
  try {
    await apply();
  } catch (error) {
    status = 'failed';
    message = error instanceof Error ? error.message : String(error);
    console.error('[webhook] apply failed', message);
  }

  const { data: completed, error: completeError } = await ledger()
    .update({ status, processed_at: new Date().toISOString(), error: message })
    .eq('organization_id', organizationId)
    .eq('delivery_id', deliveryId)
    .eq('status', 'received')
    .eq('received_at', attemptAt)
    .select('delivery_id');
  if (completeError || !completed?.length) return { status: 503, body: { error: 'Could not complete delivery' } };

  return status === 'processed'
    ? { status: 200, body: { ok: true, status } }
    : { status: 503, body: { ok: false, status, error: 'Delivery could not be applied; retry required' } };
}
