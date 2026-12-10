/**
 * ClearImportedData — the Danger zone row that deletes an organization's
 * loaded recruiting data (requisitions, candidates, events and ATS user
 * records). It used to sit beside the demo loaders on Import, one click from
 * "Load demo"; it belongs with the other irreversible actions.
 */
import React, { useState } from 'react';
import { useDashboard } from '../../hooks/useDashboardContext';
import type { ClearProgress } from '../../services/dbService';
import { Button } from '../common/controls';
import { ClearDataConfirmationModal } from '../common/ClearDataConfirmationModal';

const DANGER_SUBTLE = 'bg-destructive/10 border-destructive/30 text-destructive hover:bg-destructive/20';

export function ClearImportedData({ orgName }: { orgName: string }) {
  const { clearPersistedData, state } = useDashboard();
  // Clearing while an import or load is still writing contends for the same
  // rows, so the button waits for the load to finish.
  const busy = state.isLoading;
  const [open, setOpen] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [clearProgress, setClearProgress] = useState<ClearProgress | null>(null);
  const [clearError, setClearError] = useState<string | null>(null);

  const confirm = async () => {
    setIsClearing(true);
    setClearProgress(null);
    setClearError(null);
    try {
      const result = await clearPersistedData(progress => setClearProgress(progress));
      if (!result.success) setClearError(result.error || 'Failed to clear database');
      else setOpen(false);
    } catch (err) {
      setClearError(err instanceof Error ? err.message : 'Unknown error clearing data');
    } finally {
      setIsClearing(false);
      setClearProgress(null);
    }
  };

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">Clear imported data</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Delete every requisition, candidate, event and ATS user record in <strong className="text-sm font-medium text-foreground">{orgName}</strong>.
          Members, invitations and settings stay.
        </p>
      </div>
      <Button variant="secondary" className={`${DANGER_SUBTLE} w-full shrink-0 sm:w-auto`} onClick={() => setOpen(true)} disabled={busy} title={busy ? 'Data is still loading. Clear it once the load finishes.' : undefined}>
        Clear data
      </Button>
      <ClearDataConfirmationModal
        isOpen={open}
        onCancel={() => { setOpen(false); setClearError(null); }}
        onConfirm={() => { void confirm(); }}
        isClearing={isClearing}
        clearProgress={clearProgress}
        error={clearError}
      />
    </div>
  );
}

export default ClearImportedData;
