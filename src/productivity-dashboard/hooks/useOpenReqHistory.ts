import { useCallback, useEffect, useRef, useState } from 'react';
import { captureOpenReqSnapshot, compareOpenReqSnapshots, listOpenReqSnapshots, loadOpenReqSnapshotRecords } from '../services/openReqSnapshotService';
import type { OpenReqSnapshotRecord, OpenReqSnapshotSummary } from '../services/openReqSnapshotService';

interface Selection { orgId: string; earlier: string; later: string }
interface HistoryResult extends Selection {
  previous: OpenReqSnapshotRecord[];
  comparison: ReturnType<typeof compareOpenReqSnapshots> | null;
  error: string | null;
}

export function useOpenReqHistory(orgId: string | undefined, open: boolean) {
  const [listing, setListing] = useState<{ orgId: string; generation: number; snapshots: OpenReqSnapshotSummary[]; loading: boolean; error: string | null } | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [result, setResult] = useState<HistoryResult | null>(null);
  const [captureState, setCaptureState] = useState<{ orgId: string; pending: boolean; error: string | null } | null>(null);
  const listGeneration = useRef(0);
  const comparisonGeneration = useRef(0);
  const pendingCapture = useRef<object | null>(null);
  const invalidateComparison = useCallback(() => { comparisonGeneration.current++; }, []);
  const invalidate = useCallback(() => { listGeneration.current++; invalidateComparison(); }, [invalidateComparison]);
  const reload = useCallback(async () => {
    const request = ++listGeneration.current;
    comparisonGeneration.current++;
    setSelection(null); setResult(null); setListing(null);
    setCaptureState(current => current && current.orgId === orgId ? { ...current, error: null } : current);
    if (!orgId || !open) return;
    setListing({ orgId, generation: request, snapshots: [], loading: true, error: null });
    try {
      const snapshots = await listOpenReqSnapshots(orgId);
      if (request !== listGeneration.current) return;
      setListing({ orgId, generation: request, snapshots, loading: false, error: null });
      setSelection({ orgId, later: snapshots[0]?.id || '', earlier: snapshots[1]?.id || '' });
    } catch (failure) {
      if (request === listGeneration.current) setListing({ orgId, generation: request, snapshots: [], loading: false, error: failure instanceof Error ? failure.message : 'Could not load history.' });
    }
  }, [orgId, open]);
  useEffect(() => {
    void reload();
    return invalidate;
  }, [reload, invalidate]);
  const snapshots = open && listing && listing.orgId === orgId ? listing.snapshots : [];
  const earlier = selection && selection.orgId === orgId ? snapshots.find(snapshot => snapshot.id === selection.earlier) : undefined;
  const later = selection && selection.orgId === orgId ? snapshots.find(snapshot => snapshot.id === selection.later) : undefined;
  const issue = earlier && later ? earlier.id === later.id ? 'Choose two different captures.'
    : Date.parse(earlier.captured_at) >= Date.parse(later.captured_at) ? 'The earlier capture must come before the later capture.'
      : earlier.rule_version !== later.rule_version ? 'These captures use different counting rules. Choose captures with matching rules for a like-for-like comparison.' : null : null;
  useEffect(() => {
    const request = ++comparisonGeneration.current;
    setResult(null);
    if (!orgId || !open || !earlier || !later || issue) return;
    const identity = { orgId, earlier: earlier.id, later: later.id };
    void Promise.all([loadOpenReqSnapshotRecords(orgId, earlier.id), loadOpenReqSnapshotRecords(orgId, later.id)]).then(([previous, current]) => {
      if (request === comparisonGeneration.current) setResult({ ...identity, previous, comparison: compareOpenReqSnapshots(previous, current), error: null });
    }).catch(failure => {
      if (request === comparisonGeneration.current) setResult({ ...identity, previous: [], comparison: null, error: failure instanceof Error ? failure.message : 'Could not compare these captures.' });
    });
    return invalidateComparison;
  }, [orgId, open, earlier, later, issue, listing?.generation, invalidateComparison]);
  const matchingResult = open && result && result.orgId === orgId && result.earlier === earlier?.id && result.later === later?.id ? result : null;
  const capture = useCallback(async () => {
    if (!orgId || !open || pendingCapture.current) return;
    const token = {};
    pendingCapture.current = token;
    const request = listGeneration.current;
    setCaptureState({ orgId, pending: true, error: null });
    try {
      await captureOpenReqSnapshot(orgId);
      if (request === listGeneration.current) {
        setCaptureState({ orgId, pending: false, error: null });
        await reload();
      }
    } catch (failure) {
      if (request === listGeneration.current) setCaptureState({ orgId, pending: false, error: failure instanceof Error ? failure.message : 'Capture was not confirmed. Reload history before retrying.' });
    } finally {
      if (pendingCapture.current === token) { pendingCapture.current = null; setCaptureState(current => current?.pending ? { ...current, pending: false } : current); }
    }
  }, [orgId, open, reload]);
  return {
    snapshots, earlier, later, issue,
    comparison: matchingResult?.comparison || null,
    previousRecords: matchingResult?.previous || [],
    loading: !!orgId && open && (!listing || listing.orgId !== orgId || listing.loading),
    comparing: !!earlier && !!later && !issue && !matchingResult,
    capturing: !!captureState?.pending,
    error: open ? (listing && listing.orgId === orgId ? listing.error : null) || matchingResult?.error || (captureState && captureState.orgId === orgId ? captureState.error : null) : null,
    reload, capture,
    selectEarlier: (id: string) => { if (orgId) setSelection(current => ({ orgId, earlier: id, later: current?.orgId === orgId ? current.later : '' })); },
    selectLater: (id: string) => { if (orgId) setSelection(current => ({ orgId, later: id, earlier: current?.orgId === orgId ? current.earlier : '' })); },
  };
}
