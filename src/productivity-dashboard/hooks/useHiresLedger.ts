/**
 * useHiresLedger — the tenant's complete hire history for the Hires chart,
 * loaded beside the windowed dataset rather than from it. See
 * services/hiresLedgerService for why the window alone is not enough.
 *
 * The status is part of the data: while the ledger is loading, or if it
 * could not be read, the chart says so instead of drawing the partial
 * series as if it were the whole one. A failed read can be retried from the
 * panel, and a data refresh (`refreshKey`, the store's data version) reads
 * again, so recovery never needs an organisation change or a remount.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Candidate } from '../types/entities';
import { supabase } from '../../lib/supabase';
import { fetchHiresLedger, invalidateHiresLedger, invalidateHiresLedgerForVersion, peekHiresLedger, type HiresLedgerStatus } from '../services/hiresLedgerService';
import { stripOfferPay } from '../services/memberAccessService';
import { useMemberAccess } from './dashboardContextObject';

export type { HiresLedgerStatus } from '../services/hiresLedgerService';

export interface HiresLedger {
  rows: Candidate[];
  status: HiresLedgerStatus;
  /** Read again, past the cache. */
  retry: () => void;
}

const EMPTY: Candidate[] = [];

export function useHiresLedger(orgId: string | null | undefined, refreshKey: string | null = null): HiresLedger {
  // A page opened after the history was read starts from that read (and
  // checks it again below), so its Hires never draw first from the loaded
  // rows only and then jump.
  const [ledger, setLedger] = useState<{ rows: Candidate[]; status: HiresLedgerStatus }>(() => {
    const seen = supabase && orgId ? peekHiresLedger(orgId) : null;
    return seen ? { rows: seen, status: 'ready' } : { rows: EMPTY, status: 'idle' };
  });
  const [attempt, setAttempt] = useState(0);
  const lastKey = useRef<string | null>(refreshKey);

  useEffect(() => {
    // No client (a local or demo build): there is no ledger to read, so the
    // loaded rows are the whole history and the chart can draw from them.
    // An empty ledger leaves the consumer on its loaded rows.
    if (!supabase) {
      setLedger({ rows: EMPTY, status: 'ready' });
      return;
    }
    // Idle only while the organisation is still resolving.
    if (!orgId) {
      setLedger({ rows: EMPTY, status: 'idle' });
      return;
    }
    // A new data version means the sync moved on: read past the cache. The
    // first key seen is not a refresh.
    if (refreshKey !== lastKey.current) {
      lastKey.current = refreshKey;
      if (refreshKey !== null) invalidateHiresLedgerForVersion(orgId, refreshKey);
    }
    let current = true;
    // Keep the history already shown while a refresh is in flight, status
    // and all: a sync every ten minutes re-read it, and 'loading' dropped the
    // chart's average and trend lines until the read landed, so the panel
    // redrew and jumped. Only a first read (nothing ready yet) says loading;
    // a refresh that fails keeps the complete history it already had.
    setLedger(prev => (prev.status === 'ready' ? prev : { rows: prev.rows, status: 'loading' }));
    fetchHiresLedger(orgId, supabase)
      .then(rows => { if (current) setLedger({ rows, status: 'ready' }); })
      .catch(err => {
        console.warn(`[HiresLedger] could not load hire history: ${err?.message ?? err}`);
        if (current) setLedger(prev => (prev.status === 'ready' ? prev : { rows: prev.rows, status: 'error' }));
      });
    return () => { current = false; };
  }, [orgId, refreshKey, attempt]);

  const retry = useCallback(() => {
    if (orgId) invalidateHiresLedger(orgId);
    setAttempt(a => a + 1);
  }, [orgId]);

  // Offer pay an admin hid from this member leaves here too: these rows reach
  // past the loaded data (the weekly report pack reads their salaries).
  const hidePay = !!useMemberAccess()?.hideOfferPay;
  const rows = useMemo(() => (hidePay ? stripOfferPay(ledger.rows) : ledger.rows), [hidePay, ledger.rows]);
  return { rows, status: ledger.status, retry };
}
