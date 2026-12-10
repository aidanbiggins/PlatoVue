/**
 * FeasibilityBadgeV2
 *
 * Displays the scenario feasibility status with appropriate styling.
 * V2 version using Tailwind tokens and lucide-react icons.
 */

import React from 'react';
import { CheckCircle, AlertTriangle, XCircle, HelpCircle } from 'lucide-react';
import { Feasibility } from '../../../../types/scenarioTypes';
import { Badge, type ControlTone } from '../../../common/controls';

interface FeasibilityBadgeV2Props {
  feasibility: Feasibility;
  size?: 'sm' | 'md' | 'lg';
}

const FEASIBILITY_CONFIG: Record<
  Feasibility,
  {
    label: string;
    Icon: typeof CheckCircle;
    tone: ControlTone;
  }
> = {
  ON_TRACK: { label: 'On track', Icon: CheckCircle, tone: 'success' },
  AT_RISK: { label: 'At risk', Icon: AlertTriangle, tone: 'warning' },
  IMPOSSIBLE: { label: 'Unlikely', Icon: XCircle, tone: 'destructive' },
  NOT_ENOUGH_DATA: { label: 'Insufficient data', Icon: HelpCircle, tone: 'neutral' },
};

/** The word this page uses for each feasibility value (the badge and the answer card share it). */
export const FEASIBILITY_LABEL: Record<Feasibility, string> = {
  ON_TRACK: FEASIBILITY_CONFIG.ON_TRACK.label,
  AT_RISK: FEASIBILITY_CONFIG.AT_RISK.label,
  IMPOSSIBLE: FEASIBILITY_CONFIG.IMPOSSIBLE.label,
  NOT_ENOUGH_DATA: FEASIBILITY_CONFIG.NOT_ENOUGH_DATA.label,
};

export function FeasibilityBadgeV2({ feasibility, size = 'md' }: FeasibilityBadgeV2Props) {
  const config = FEASIBILITY_CONFIG[feasibility];
  const Icon = config.Icon;

  const sizeClasses = {
    sm: '',
    md: 'text-sm px-2.5 py-1',
    lg: 'text-base px-3 py-1.5',
  };

  const iconSizes = {
    sm: 12,
    md: 14,
    lg: 16,
  };

  return (
    <Badge tone={config.tone} className={`gap-1 ${sizeClasses[size]}`}>
      <Icon size={iconSizes[size]} aria-hidden="true" />
      {config.label}
    </Badge>
  );
}

export default FeasibilityBadgeV2;
