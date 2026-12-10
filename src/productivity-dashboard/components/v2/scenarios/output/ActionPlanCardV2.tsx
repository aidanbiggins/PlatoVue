/**
 * ActionPlanCardV2
 *
 * Displays the generated actions from a scenario with expand/collapse.
 * V2 version using glass-panel, Tailwind tokens, and lucide-react icons.
 */

import React, { useState } from 'react';
import { ChevronUp, ChevronDown, CheckCircle } from 'lucide-react';
import { LabelTitle } from '../../HeadingsV2';
import { Badge, Button, type ControlTone } from '../../../common/controls';
import { ActionItem } from '../../../../types/actionTypes';
import { personLineProps, useReportingLinesOn } from '../../common/personLine';

interface ActionPlanCardV2Props {
  actions: ActionItem[];
  /** Applied to every rendered string — the scenario panel uses it to mask names. */
  transformText?: (text: string) => string;
  className?: string;
}

/** The app's one priority vocabulary: P0 blocks, P1 slows, P2 informs (neutral). */
const PRIORITY_TONE: Record<string, ControlTone> = {
  P0: 'destructive',
  P1: 'warning',
  P2: 'neutral',
};

export function ActionPlanCardV2({
  actions,
  transformText = (text) => text,
  className = '',
}: ActionPlanCardV2Props) {
  const [expanded, setExpanded] = useState(false);
  const [expandedAction, setExpandedAction] = useState<string | null>(null);
  const linesOn = useReportingLinesOn();

  // Group by priority
  const p0Actions = actions.filter((a) => a.priority === 'P0');
  const p1Actions = actions.filter((a) => a.priority === 'P1');
  const p2Actions = actions.filter((a) => a.priority === 'P2');
  const priorityGroups = [
    { key: 'P0', count: p0Actions.length },
    { key: 'P1', count: p1Actions.length },
    { key: 'P2', count: p2Actions.length },
  ].filter(group => group.count > 0);

  const visibleActions = expanded ? actions : actions.slice(0, 5);

  return (
    <div className={`glass-panel p-4 ${className}`}>
      <div className="flex items-center justify-between mb-3 pb-2 border-b border-border/50">
        <LabelTitle>Action plan</LabelTitle>
        {actions.length > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {actions.length.toLocaleString()} {actions.length === 1 ? 'action' : 'actions'}
          </span>
        )}
      </div>

      {/* Priority summary — only when there is more than one priority to sum up;
          with one, every row already carries its badge. */}
      {priorityGroups.length > 1 && (
        <div className="flex gap-2 flex-wrap mb-3">
          {priorityGroups.map(group => (
            <Badge key={group.key} tone={PRIORITY_TONE[group.key]} className="tabular-nums">
              {group.count} {group.key}
            </Badge>
          ))}
        </div>
      )}

      {actions.length === 0 ? (
        <p className="text-muted-foreground mb-0 flex items-center">
          <CheckCircle size={16} className="mr-2 text-success" />
          No immediate actions required
        </p>
      ) : (
        <>
          <div className="space-y-2">
            {visibleActions.map((action) => {
              const isExpanded = expandedAction === action.action_id;

              const detailsId = `action-detail-${action.action_id}`;

              return (
                <div key={action.action_id}>
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-controls={detailsId}
                    className="w-full flex items-start text-left min-h-[44px] py-1 rounded-lg group outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors"
                    onClick={() => setExpandedAction(isExpanded ? null : action.action_id)}
                  >
                    <Badge tone={PRIORITY_TONE[action.priority] ?? 'info'} className="mr-2 mt-0.5 min-w-[28px] justify-center">
                      {action.priority}
                    </Badge>
                    <span className="flex-1">
                      <span className="block text-foreground group-hover:text-primary transition-colors">
                        {transformText(action.title)}
                      </span>
                      <small className="block text-muted-foreground">
                        Due in {action.due_in_days.toLocaleString()} {action.due_in_days === 1 ? 'day' : 'days'}
                        {action.owner_name && <>{' | '}<span {...personLineProps(action.owner_type === 'TA_OPS' ? null : action.owner_id, linesOn)}>{action.owner_name}</span></>}
                      </small>
                    </span>
                    {isExpanded ? (
                      <ChevronUp size={16} className="text-muted-foreground shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown size={16} className="text-muted-foreground shrink-0" aria-hidden="true" />
                    )}
                  </button>

                  {isExpanded && (
                    <div id={detailsId} className="mt-2 pl-10 space-y-2">
                      {action.evidence && (
                        <div>
                          <small className="text-muted-foreground">Evidence: </small>
                          <small className="text-foreground">
                            {transformText(action.evidence.short_reason)}
                          </small>
                        </div>
                      )}
                      {action.recommended_steps && action.recommended_steps.length > 0 && (
                        <div>
                          <small className="text-muted-foreground block mb-1">
                            Recommended steps:
                          </small>
                          <ol className="text-sm mb-0 pl-4 list-decimal space-y-1">
                            {action.recommended_steps.map((step, idx) => (
                              <li key={idx} className="text-foreground">
                                {step}
                              </li>
                            ))}
                          </ol>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {actions.length > 5 && (
            <Button
              variant="link"
              className="min-h-[44px] mt-3"
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? 'Show less' : `Show all ${actions.length.toLocaleString()} actions`}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

export default ActionPlanCardV2;
