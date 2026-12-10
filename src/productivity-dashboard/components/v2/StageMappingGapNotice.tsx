/**
 * StageMappingGapNotice — Data health's line for a funnel stage no ATS stage
 * maps to (Screen, HM screen, Onsite or Offer). Conversion through that stage
 * cannot be counted until one does, and the fix is in Settings › Stage
 * mapping, which warns with the same rule (missingFunnelStageMappings).
 */
import React, { useMemo } from 'react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { Notice } from '../common/controls';
import { InAppLink } from './common/InAppLink';
import { missingFunnelStageMappings } from '../../services/stageNormalization';
import { stageLabel } from './canonicalStageOptions';
import type { Candidate, Event } from '../../types';
import type { StageMapping } from '../../types/config';
import { useAuth } from '../../../contexts/AuthContext';

function listOf(labels: string[]): string {
  return labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}` : labels[0];
}

function MappingLink() {
  const navigate = useNavigate();
  return <InAppLink tone="primary" onClick={() => navigate('/settings/stage-mapping')}>Open Settings › Stage mapping</InAppLink>;
}

interface StageMappingGapNoticeProps {
  savedMappings: StageMapping[];
  candidates: Candidate[];
  events: Event[];
}

export function StageMappingGapNotice({ savedMappings, candidates, events }: StageMappingGapNoticeProps) {
  const inRouter = useInRouterContext();
  // Stage mapping is an admin page: a member reads who fixes it, with no link to a page they cannot open.
  const { canManageMembers } = useAuth();
  const missing = useMemo(() => missingFunnelStageMappings(savedMappings, candidates, events), [savedMappings, candidates, events]);
  if (missing.length === 0) return null;
  const labels = missing.map(stageLabel);
  return (
    <Notice tone="warning" title={`No ATS stage maps to ${listOf(labels)}`} action={inRouter && canManageMembers ? <MappingLink /> : undefined}>
      Conversion through {labels.length === 1 ? 'that stage' : 'those stages'} cannot be counted until one does. An admin maps it in Settings › Stage mapping.
    </Notice>
  );
}

export default StageMappingGapNotice;
