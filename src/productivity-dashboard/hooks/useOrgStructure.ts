import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { loadOrgStructure, publishOrgStructure } from '../services/orgStructureService';
import type { OrgStructurePayload, OrgStructureVersion } from '../types/orgStructure';

export function useOrgStructure() {
  const { currentOrg } = useAuth();
  const orgId = currentOrg?.id;
  const [result, setResult] = useState<{ orgId?: string; version: OrgStructureVersion | null; loading: boolean; error: string | null }>({ version: null, loading: true, error: null });
  const [saving, setSaving] = useState(false);
  const pendingSave = useRef(false);
  const request = useRef(0);
  const invalidate = useCallback(() => { request.current++; }, []);
  const activeOrg = useRef(orgId);
  activeOrg.current = orgId;
  const reload = useCallback(async () => {
    const generation = ++request.current;
    setResult({ orgId, version: null, loading: true, error: null });
    if (!orgId) { setResult({ orgId, version: null, loading: false, error: 'Select a workspace to use organization structure.' }); return; }
    try {
      const version = await loadOrgStructure(orgId);
      if (generation === request.current && activeOrg.current === orgId) setResult({ orgId, version, loading: false, error: null });
    } catch (error) {
      if (generation === request.current && activeOrg.current === orgId) setResult({ orgId, version: null, loading: false, error: error instanceof Error ? error.message : 'Could not load structure.' });
    }
  }, [orgId]);
  useEffect(() => { void reload(); return invalidate; }, [reload, invalidate]);
  const save = async (payload: OrgStructurePayload) => {
    if (!orgId || result.orgId !== orgId || result.loading || result.error || pendingSave.current) throw new Error('Reload the current structure before publishing.');
    const generation = request.current;
    pendingSave.current = true;
    setSaving(true);
    try {
      const version = await publishOrgStructure(orgId, result.version?.revision || 0, payload);
      if (generation !== request.current || activeOrg.current !== orgId) throw new Error('Workspace changed. Check the structure in the original workspace.');
      setResult({ orgId, version, loading: false, error: null });
      return version;
    } finally { pendingSave.current = false; setSaving(false); }
  };
  return { orgId, version: result.orgId === orgId ? result.version : null, loading: result.orgId !== orgId || result.loading, error: result.orgId === orgId ? result.error : null, saving, reload, save };
}
