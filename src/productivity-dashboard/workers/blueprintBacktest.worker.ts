// Weeks start on Monday everywhere in PlatoVue. The main bundle loads this
// setting at startup; a worker is its own bundle and must load it too, or
// every weekly number it computes starts on Sunday while the drawers that
// open those numbers start on Monday.
import '../../weekStart';
import { runBlueprintBacktest, type BlueprintBacktestInput } from '../services/blueprint/blueprintBacktest';

const workerScope = globalThis as unknown as Worker;

function ensureDate(v: unknown): Date | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'number' || typeof v === 'string') return new Date(v);
  return null;
}

/** Dates cross as epoch numbers; rehydrate in place rather than copy the whole dataset. */
function rehydrateDatesInPlace(input: BlueprintBacktestInput): void {
  for (const r of input.requisitions as any[]) {
    r.opened_at = ensureDate(r.opened_at);
    r.closed_at = ensureDate(r.closed_at);
    r.target_start_date = ensureDate(r.target_start_date);
  }
  for (const c of input.candidates as any[]) {
    c.applied_at = ensureDate(c.applied_at);
    c.first_contacted_at = ensureDate(c.first_contacted_at);
    c.current_stage_entered_at = ensureDate(c.current_stage_entered_at);
    c.hired_at = ensureDate(c.hired_at);
    c.offer_extended_at = ensureDate(c.offer_extended_at);
    c.offer_accepted_at = ensureDate(c.offer_accepted_at);
    c.rejected_at = ensureDate(c.rejected_at);
    c.withdrawn_at = ensureDate(c.withdrawn_at);
    c.offer_declined_at = ensureDate(c.offer_declined_at);
  }
  for (const e of input.events as any[]) e.event_at = ensureDate(e.event_at);
}

workerScope.addEventListener('message', (event: MessageEvent<{ type: string; id: string; input: BlueprintBacktestInput }>) => {
  if (event.data?.type !== 'measure') return;
  const { id, input } = event.data;
  workerScope.postMessage({ type: 'started', id });
  try {
    rehydrateDatesInPlace(input);
    workerScope.postMessage({ type: 'complete', id, result: runBlueprintBacktest(input) });
  } catch {
    workerScope.postMessage({ type: 'error', id });
  }
});
