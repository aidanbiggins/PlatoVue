import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { peekCandidateNames, resolveCandidateNames, type CandidateNamesStatus } from '../services/candidateNamesService';
import { DemoCandidateNamesContext } from './demoCandidateNames';

export interface CandidateNamesResult {
  names: Map<string, string>;
  /** 'denied' when this account may not see names; 'unavailable' when the call failed. */
  status: CandidateNamesStatus;
  /** A request is in flight for ids not yet in memory. */
  loading: boolean;
}

const EMPTY = new Map<string, string>();

/** Names supplied by the page itself (see demoCandidateNames.ts). */
export { DemoCandidateNamesContext };

/**
 * Names for the candidate ids on screen, memory-only. Names already in
 * memory are returned on the first render; only the rest are requested.
 * Accounts without the candidate_names.view grant never call the server.
 */
export function useCandidateNames(candidateIds: readonly string[]): CandidateNamesResult {
  const demoNames = useContext(DemoCandidateNamesContext);
  const { currentOrg, canViewCandidateNames } = useAuth();
  const orgId = currentOrg?.id ?? null;
  const key = useMemo(() => [...new Set(candidateIds.filter(Boolean))].sort().join('\u0001'), [candidateIds]);
  // A result belongs to the organization and grant it was asked under, not
  // only to the ids: after a switch, the old organization's names never show.
  const resultKey = `${orgId ?? ''}\u0002${canViewCandidateNames ? 1 : 0}\u0002${key}`;
  const [state, setState] = useState<{ key: string; names: Map<string, string>; status: CandidateNamesStatus }>({ key: '', names: EMPTY, status: 'ok' });
  const latest = useRef(0);

  // What memory already holds for this page, on this render.
  const peeked = useMemo(
    () => (orgId && canViewCandidateNames && key ? peekCandidateNames(orgId, key.split('\u0001')) : EMPTY),
    [orgId, canViewCandidateNames, key],
  );

  useEffect(() => {
    if (demoNames) return;
    if (!orgId || !canViewCandidateNames || !key) {
      latest.current += 1;
      setState({ key: resultKey, names: EMPTY, status: canViewCandidateNames ? 'ok' : 'denied' });
      return;
    }
    const version = ++latest.current;
    // Closing the drawer or moving to other ids stops the batches not yet asked.
    const controller = new AbortController();
    resolveCandidateNames(orgId, key.split('\u0001'), controller.signal).then((result) => {
      if (version !== latest.current) return;
      setState({ key: resultKey, names: result.names, status: result.status });
    });
    return () => controller.abort();
  }, [demoNames, orgId, canViewCandidateNames, key, resultKey]);

  const demo = useMemo(() => {
    if (!demoNames) return null;
    const names = new Map<string, string>();
    if (key) for (const id of key.split('\u0001')) { const name = demoNames.get(id); if (name) names.set(id, name); }
    return names;
  }, [demoNames, key]);

  if (demo) return { names: demo, status: 'ok', loading: false };
  if (!canViewCandidateNames) return { names: EMPTY, status: 'denied', loading: false };
  if (state.key === resultKey) return { names: state.names, status: state.status, loading: false };
  const allInMemory = key !== '' && key.split('\u0001').every((id) => peeked.has(id));
  return { names: peeked, status: 'ok', loading: Boolean(key) && !allInMemory };
}
