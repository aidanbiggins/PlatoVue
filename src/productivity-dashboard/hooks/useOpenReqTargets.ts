import { useCallback, useEffect, useRef, useState } from 'react';
import { loadReqTargets, saveReqTarget } from '../services/openReqTargets';
import type { ReqTargetVersion } from '../services/openReqTargets';

export function useOpenReqTargets(orgId: string | undefined, reqIds: string[]) {
  const key = JSON.stringify([...reqIds].sort());
  const active = useRef(orgId); active.current = orgId;
  const generation = useRef(0);
  const pendingSave = useRef(false);
  const invalidate = useCallback(() => { generation.current++; }, []);
  const [state, setState] = useState<{ orgId?: string; key: string; values: Map<string, ReqTargetVersion>; error: string | null; ready: boolean }>({ key: '', values: new Map(), error: null, ready: false });
  const reload = useCallback(async () => {
    const request = ++generation.current;
    if (!orgId) return;
    try {
      const values = await loadReqTargets(orgId, JSON.parse(key));
      if (active.current === orgId && request === generation.current) setState({ orgId, key, values: new Map(values.map(value => [value.req_id, value])), error: null, ready: true });
    } catch (error) {
      if (active.current === orgId && request === generation.current) setState(previous => ({ ...previous, orgId, key, ready: false, error: error instanceof Error ? error.message : 'Could not load shared targets.' }));
    }
  }, [orgId, key]);
  useEffect(() => {
    void reload();
    const refresh = () => { if (document.visibilityState === 'visible') void reload(); };
    const timer = setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { invalidate(); clearInterval(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [reload, invalidate]);
  const save = async (reqId: string, revision: number, date: string | null) => {
    if (!orgId || active.current !== orgId || !state.ready || state.orgId !== orgId || pendingSave.current) throw new Error('Reload shared targets before saving.');
    pendingSave.current = true;
    try {
      const saved = await saveReqTarget(orgId, reqId, revision, date);
      if (active.current !== orgId) throw new Error('Workspace changed. Check the target in the original workspace.');
      generation.current++;
      setState(previous => previous.orgId !== orgId || (previous.values.get(reqId)?.revision || 0) > saved.revision ? previous : { ...previous, values: new Map(previous.values).set(reqId, saved) });
      return saved;
    } finally { pendingSave.current = false; }
  };
  return { values: state.orgId === orgId ? state.values : new Map<string, ReqTargetVersion>(), ready: state.orgId === orgId && state.key === key && state.ready, error: state.orgId === orgId ? state.error : null, reload, save };
}
