/**
 * ConfidenceCardV2
 *
 * Displays the confidence assessment with sample sizes.
 * V2 version using glass-panel and Tailwind tokens.
 */

import React from 'react';
import { ShieldCheck, ShieldAlert, ShieldX, Info, Check } from 'lucide-react';
import { LabelTitle } from '../../HeadingsV2';
import { CONFIDENCE_LABEL, toConfidenceKey, type ConfidenceKey } from '../../confidenceTone';
import { ConfidenceAssessment } from '../../../../types/scenarioTypes';

interface ConfidenceCardV2Props {
  confidence: ConfidenceAssessment;
  className?: string;
}

/**
 * Icon and text colour per level. The colour is the app's one confidence scale
 * (`components/v2/confidenceTone`) — this card used to paint MED amber and LOW
 * red, so the same "MED" read blue on Capacity and amber here.
 */
const LEVEL_CONFIG: Record<
  ConfidenceKey,
  { Icon: typeof ShieldCheck; colorClass: string }
> = {
  HIGH: { Icon: ShieldCheck, colorClass: 'text-success' },
  MED: { Icon: ShieldAlert, colorClass: 'text-info' },
  LOW: { Icon: ShieldX, colorClass: 'text-warning' },
  INSUFFICIENT: { Icon: ShieldX, colorClass: 'text-muted-foreground' },
};

export function ConfidenceCardV2({ confidence, className = '' }: ConfidenceCardV2Props) {
  const level = toConfidenceKey(confidence.level);
  const config = LEVEL_CONFIG[level];
  const Icon = config.Icon;

  return (
    <div className={`glass-panel p-4 ${className}`}>
      <div className="mb-3 pb-2 border-b border-border/50"><LabelTitle>Confidence</LabelTitle></div>

      <div className="flex items-center mb-3">
        <Icon size={20} className={`mr-2 ${config.colorClass}`} />
        <span className={`font-bold ${config.colorClass}`}>{CONFIDENCE_LABEL[level]}</span>
      </div>

      {confidence.reasons.length > 0 && (
        <div className="mb-3 space-y-1">
          {confidence.reasons.map((reason, idx) => (
            <div key={idx} className="text-muted-foreground text-sm flex items-start">
              <Info size={14} className="mr-1 mt-0.5 shrink-0" />
              {reason}
            </div>
          ))}
        </div>
      )}

      {confidence.sample_sizes.length > 0 && (
        <div>
          <small className="text-muted-foreground block mb-2">Sample sizes</small>
          <div className="space-y-1">
            {confidence.sample_sizes.map((sample) => (
              <div key={sample.metric_key} className="flex justify-between items-center">
                <span className="text-muted-foreground text-sm">
                  {formatMetricKey(sample.metric_key)}
                </span>
                <span className={`text-sm ${sample.sufficient ? 'text-success' : 'text-destructive'}`}>
                  n={sample.n.toLocaleString()}
                  {sample.sufficient ? (
                    <Check size={12} className="inline ml-1" />
                  ) : (
                    <span className="ml-1">(need {sample.threshold.toLocaleString()})</span>
                  )}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Format a snake_case metric key for display, in sentence case. Shared with
 * BottlenecksCardV2 so the same key never reads "capacity_gap" in one card and
 * "Capacity gap" in the next.
 */
export function formatMetricKey(key: string): string {
  const words = key
    .replace(/([a-z])([A-Z])/g, (_, before: string, upper: string) => `${before} ${upper.toLowerCase()}`)
    .replace(/[_.]+/g, ' ')
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export default ConfidenceCardV2;
