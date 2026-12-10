import React, { useEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useOrgStructure } from '../../hooks/useOrgStructure';
import { useMask } from '../../contexts/DataMaskingContext';
import { buildHiringManagerTree, NO_HIRING_MANAGERS } from '../../services/hiringManagerTree';
import { orgMatchIds, orgScopeNodeIds } from '../../services/orgStructureParser';
import { applyFiltersToSearch } from '../../utils/urlState';
import { useMemberAccess } from '../../hooks/dashboardContextObject';
import { followsHiringManagerTeam } from '../../services/memberAccessService';
import type { MetricFilters } from '../../types';
import { FilterBar, FilterBarProps } from './FilterBar';
import { HiringManagerPicker } from './HiringManagerPicker';
import { Button, Checkbox } from './controls';

interface WorkspaceFilterBarProps extends FilterBarProps {
  /** The hiring-manager chip's own words ("Odile Whitfield & team"), or null when that filter is off, so a page can name its scope the same way. */
  onHiringManagerSummary?: (summary: string | null) => void;
}

export function WorkspaceFilterBar({ onHiringManagerSummary, ...props }: WorkspaceFilterBarProps) {
  const structure = useOrgStructure();
  const location = useLocation();
  const navigate = useNavigate();
  const { mask } = useMask();
  const payload = structure.version?.payload;
  const tree = useMemo(() => {
    const managerIds = new Set(props.requisitions.map(req => req.hiring_manager_id));
    const managers = new Map(props.users.filter(user => user.role === 'HiringManager' || managerIds.has(user.user_id)).map(user => [user.user_id, { user_id: user.user_id, name: user.name }]));
    for (const id of managerIds) if (id && !managers.has(id)) managers.set(id, { user_id: id, name: id });
    return buildHiringManagerTree(payload, [...managers.values()]);
  }, [payload, props.users, props.requisitions]);
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const includeReviewQueues = props.currentInventory && params.get('reviewQueues') === '1';
  const reviewQueuesControl = props.currentInventory ? <Checkbox label="Include review queues" rowClassName="flex gap-2" checked={!!includeReviewQueues} onCheckedChange={checked => { const next = new URLSearchParams(location.search); if (checked === true) next.set('reviewQueues', '1'); else next.delete('reviewQueues'); navigate({ pathname: location.pathname, search: next.toString() }, { replace: true }); }} /> : undefined;
  const clearAll = () => {
    const cleared = { recruiterIds: undefined, functions: undefined, businessUnits: undefined, costCenters: undefined, jobFamilies: undefined, levels: undefined, regions: undefined, hiringManagerIds: undefined, sources: undefined };
    props.onChange(cleared);
    const next = new URLSearchParams(location.search);
    next.delete('orgRoot'); next.delete('orgDepth'); next.delete('reviewQueues');
    navigate({ pathname: location.pathname, search: applyFiltersToSearch(next.toString(), { ...props.filters, ...cleared }) }, { replace: true });
  };
  const rootId = props.currentInventory ? params.get('orgRoot') : null;
  const selected = useMemo(() => {
    if (!rootId) return props.filters.hiringManagerIds;
    const depth = params.get('orgDepth');
    const nodes = orgScopeNodeIds(payload?.nodes || [], rootId, depth === 'own' || depth === 'direct' ? depth : 'all');
    const ids = Object.entries(payload?.matches || {}).filter(([id]) => nodes.has(id)).flatMap(([, value]) => orgMatchIds(value));
    const existing = new Set(props.filters.hiringManagerIds || []);
    const included = existing.size ? ids.filter(id => existing.has(id)) : ids;
    return included.length ? included : [NO_HIRING_MANAGERS];
  }, [payload, rootId, params, props.filters.hiringManagerIds]);
  const selectedSet = useMemo(() => new Set(selected || []), [selected]);
  const people = useMemo(() => tree.rows.filter(row => row.ownIds.some(id => selectedSet.has(id))), [tree, selectedSet]);
  const selectedBranch = useMemo(() => {
    if (!selectedSet.size) return null;
    const prefix = [0];
    for (const account of tree.accounts) prefix.push(prefix[prefix.length - 1] + (selectedSet.has(account) ? 1 : 0));
    return tree.rows.filter(row => prefix[row.end] - prefix[row.start] === selectedSet.size).reduce<(typeof tree.rows)[number] | null>((best, row) => !best || row.end - row.start < best.end - best.start ? row : best, null);
  }, [tree, selectedSet]);
  const rootName = payload?.nodes.find(node => node.id === rootId)?.name;
  const branchLabel = selectedBranch ? `${mask(selectedBranch.name, 'name')}${selectedBranch.hasChildren ? selectedBranch.end - selectedBranch.start === selectedSet.size ? ' & team' : ' · custom team' : ''}` : null;
  // A member locked to a leader's team (followsHiringManagerTeam): the chip names the leader.
  const lock = useMemberAccess()?.lockedFilters;
  const teamLeaderId = followsHiringManagerTeam(lock) ? lock?.hiringManagerLeaderIds?.[0] : undefined;
  const teamLeaderName = teamLeaderId ? props.users.find(user => user.user_id === teamLeaderId)?.name : undefined;
  const summary = teamLeaderName && !rootId ? `${mask(teamLeaderName, 'name')} & team` : rootId ? `${rootName ? mask(rootName, 'name') : 'Unavailable leader'} · ${params.get('orgDepth') === 'own' ? 'own roles' : params.get('orgDepth') === 'direct' ? 'direct team' : 'team'}` : !selected?.length ? 'All' : branchLabel || (people.length === 1 ? mask(people[0].name, 'name') : people.length ? `${people.length} people selected` : 'No matching managers');
  const hiringManagerActive = !!rootId || !!selected?.length;
  useEffect(() => { onHiringManagerSummary?.(hiringManagerActive ? summary : null); }, [onHiringManagerSummary, hiringManagerActive, summary]);
  const change = (incoming: Partial<MetricFilters>) => {
    props.onChange(incoming);
    if (Object.prototype.hasOwnProperty.call(incoming, 'hiringManagerIds') && rootId) {
      const next = new URLSearchParams(location.search);
      next.delete('orgRoot');
      next.delete('orgDepth');
      navigate({ pathname: location.pathname, search: applyFiltersToSearch(next.toString(), { ...props.filters, ...incoming }) }, { replace: true });
    }
  };
  const notice = <div className="text-xs text-muted-foreground">
    {structure.loading ? <span role="status">Loading reporting teams…</span> : structure.error ? <><span role="status">Reporting teams unavailable. Individual managers are still selectable.</span><Button variant="ghost" size="sm" onClick={() => void structure.reload()}>Retry</Button></> : !payload ? <span>No published org structure. Choose individual managers or </span> : <span>Structure as of {payload.asOf}. Reporting lines do not change access. </span>}
    <Button variant="ghost" size="sm" onClick={() => navigate('/settings/org-structure')}>Org Structure</Button>
  </div>;
  return <FilterBar {...props} onChange={change} onClearAll={props.currentInventory ? clearAll : props.onClearAll} reviewQueuesControl={reviewQueuesControl} reviewQueuesIncluded={!!includeReviewQueues} hiringManagerActive={hiringManagerActive} hiringManagerSummary={summary} hiringManagerControl={<HiringManagerPicker key={structure.orgId || 'no-workspace'} tree={tree} selected={selected} summary={summary} onChange={ids => change({ hiringManagerIds: ids })} notice={notice} />} />;
}
