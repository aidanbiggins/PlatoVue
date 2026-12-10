import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { formatUTCDate } from '../../../types/onTrackPlanTypes';
import type { InfeasibleReason, ResolutionOption } from '../../../types/waterfallTypes';
import { PanelTitle, TinyLabel } from '../HeadingsV2';
import { Button } from '../../common/controls';

interface InfeasibleCardProps {
  reason: InfeasibleReason;
  stage: string;
  detail: string;
  resolutionOptions: ResolutionOption[];
  onSelectDate?: (date: Date) => void;
  nearestFeasible?: { date: Date; status: string } | null;
}

export function InfeasibleCard({ reason, stage, detail, resolutionOptions, onSelectDate, nearestFeasible }: InfeasibleCardProps) {
  return (
    <div className="glass-panel p-4" style={{ borderLeftWidth: 4, borderLeftColor: 'hsl(var(--destructive))' }}>
      <div className="flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-destructive flex-shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <PanelTitle className="text-destructive">
            {reason === 'calendar' ? 'Not enough time' : 'Not enough capacity'}
          </PanelTitle>
          <p className="text-sm text-muted-foreground mt-1">
            {detail}
          </p>

          {nearestFeasible && (
            <div className="mt-3 bg-muted/30 border border-border/50 rounded-lg p-3">
              <TinyLabel className="mb-1">Nearest achievable date</TinyLabel>
              <div className="text-lg tabular-nums font-semibold text-foreground">
                {formatUTCDate(nearestFeasible.date)}
              </div>
              <div className="text-xs text-muted-foreground mt-0.5">
                Stage capacity at that date: {nearestFeasible.status}
              </div>
              {onSelectDate && (
                <Button
                  variant="primary"
                  size="sm"
                  className="mt-2"
                  onClick={() => onSelectDate(nearestFeasible.date)}
                >
                  Move to {formatUTCDate(nearestFeasible.date)}
                </Button>
              )}
            </div>
          )}

          {resolutionOptions.length > 0 && (
            <div className="mt-3 space-y-2">
              <TinyLabel>Options</TinyLabel>
              {resolutionOptions.map(option => (
                <div key={option.id} className="bg-muted/30 border border-border/50 rounded-lg p-3">
                  <div className="text-sm text-foreground">{option.description}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{option.impact}</div>
                  {option.type === 'slide_date' && option.nearestFeasibleDate && onSelectDate && (
                    <Button
                      variant="primary"
                      size="sm"
                      className="mt-2"
                      onClick={() => onSelectDate(option.nearestFeasibleDate!)}
                    >
                      Move to {formatUTCDate(option.nearestFeasibleDate)}
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
