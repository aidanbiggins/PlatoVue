/**
 * GenerateActionPlanButtonV2
 *
 * Adds scenario actions to the unified Action Queue.
 * V2 version using Tailwind tokens and lucide-react icons.
 */

import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClipboardPlus, Info, AlertTriangle } from 'lucide-react';
import { Button, ConfirmDialog, Badge } from '../../../common';
import { ActionItem } from '../../../../types/actionTypes';
import { loadActionStates, mergeScenarioActions } from '../../../../services/actionQueueService';
import { getPathFromTab } from '../../../../routes/routes';

interface GenerateActionPlanButtonV2Props {
  actions: ActionItem[];
  datasetId: string;
}

/** The app's one priority vocabulary: P0 blocks, P1 slows, P2 informs (neutral). */
const PRIORITY_TONE: Record<string, 'destructive' | 'warning' | 'neutral'> = {
  P0: 'destructive',
  P1: 'warning',
  P2: 'neutral',
};

/** In-app feedback in place of the browser `alert()` this used to fire. */
type Notice = { tone: 'info' | 'error'; text: string };

export function GenerateActionPlanButtonV2({ actions, datasetId }: GenerateActionPlanButtonV2Props) {
  const navigate = useNavigate();
  const [isLoading, setIsLoading] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [newActionsCount, setNewActionsCount] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);

  const handleClick = async () => {
    if (actions.length === 0) return;

    setNotice(null);

    // Check for existing actions
    const existingStates = loadActionStates(datasetId);
    const existingIds = existingStates?.actions
      ? new Set(Object.keys(existingStates.actions))
      : new Set<string>();
    const newActions = actions.filter((a) => !existingIds.has(a.action_id));

    if (newActions.length === 0) {
      setNotice({
        tone: 'info',
        text: 'All actions from this scenario are already in your Action Queue.',
      });
      return;
    }

    setNewActionsCount(newActions.length);
    setShowConfirm(true);
  };

  const handleConfirm = async () => {
    setIsLoading(true);
    try {
      // Merge actions into the unified queue
      await mergeScenarioActions(actions, datasetId);

      // Navigate to Control Tower with highlight. The path comes from
      // routes.tsx — "/control-tower" is not a route, so this used to drop the
      // user on the Command Center after adding their actions.
      navigate(getPathFromTab('control-tower'), {
        state: {
          highlightActions: actions.map((a) => a.action_id),
          toast: `Added ${newActionsCount} actions to your Action Queue`,
        },
      });
    } catch (error) {
      console.error('Failed to add actions:', error);
      setNotice({ tone: 'error', text: 'Could not add the actions. Try again.' });
    } finally {
      setIsLoading(false);
      setShowConfirm(false);
    }
  };

  if (actions.length === 0) {
    return (
      <Button variant="primary" icon={ClipboardPlus} disabled>
        No actions to add
      </Button>
    );
  }

  const NoticeIcon = notice?.tone === 'error' ? AlertTriangle : Info;

  return (
    <>
      <Button
        variant="primary"
        icon={ClipboardPlus}
        loading={isLoading}
        onClick={handleClick}
      >
        {isLoading ? 'Adding…' : `Add to action queue (${actions.length})`}
      </Button>

      {notice && (
        <p
          role="status"
          className={`w-full mt-2 flex items-start gap-2 text-sm ${
            notice.tone === 'error' ? 'text-destructive' : 'text-muted-foreground'
          }`}
        >
          <NoticeIcon className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          {notice.text}
        </p>
      )}

      <ConfirmDialog
        open={showConfirm}
        title="Add to action queue"
        confirmLabel="Add actions"
        onConfirm={handleConfirm}
        onCancel={() => setShowConfirm(false)}
        busy={isLoading}
      >
        <div className="space-y-3">
          <p className="text-sm text-foreground leading-relaxed">
            Add {newActionsCount} actions from this scenario to your Action Queue?
          </p>
          <div className="space-y-2">
            {actions.slice(0, 3).map((action) => (
              <div key={action.action_id} className="flex items-center gap-2">
                <Badge tone={PRIORITY_TONE[action.priority] ?? 'neutral'}>{action.priority}</Badge>
                <span className="text-sm text-foreground">{action.title}</span>
              </div>
            ))}
            {actions.length > 3 && (
              <p className="text-xs text-muted-foreground">
                …and {actions.length - 3} more
              </p>
            )}
          </div>
        </div>
      </ConfirmDialog>
    </>
  );
}

export default GenerateActionPlanButtonV2;
