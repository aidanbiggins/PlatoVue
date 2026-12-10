/**
 * The org's interview steps and the one way to save an admin's answers
 * (DashboardConfig.interviewSteps, docs/interview-steps-2026-10-11.md).
 * Read from the loaded store before any filter (rawDataStore), so the steps
 * listed never depend on the Source filter.
 */
import { useCallback, useMemo } from 'react';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useAuth } from '../../../../contexts/AuthContext';
import { interviewStepInventory, type InterviewStepRow } from '../../../services/interviewStepInventory';
import type { InterviewStepDecision } from '../../../types/config';

export interface SaveStepsResult {
  saved: boolean;
  error?: string;
}

export function useInterviewSteps() {
  const { state, rawDataStore, updateConfig } = useDashboard();
  const { supabaseUser, canManageMembers } = useAuth();
  const steps = state.dataStore.config.interviewSteps;
  const events = (rawDataStore ?? state.dataStore).events;
  const rows: InterviewStepRow[] = useMemo(() => interviewStepInventory(events, steps), [events, steps]);
  const needsAnswer = useMemo(() => rows.filter(r => r.needsAnswer), [rows]);

  /** Apply answers by step key; null clears a step back to Greenhouse's stage. */
  const save = useCallback(async (changes: Record<string, InterviewStepDecision | null>): Promise<SaveStepsResult> => {
    const next = { ...(state.dataStore.config.interviewSteps ?? {}) };
    for (const [kit, decision] of Object.entries(changes)) {
      if (decision) next[kit] = decision; else delete next[kit];
    }
    try {
      const result = await updateConfig({ ...state.dataStore.config, interviewSteps: next });
      return result?.saved ? { saved: true } : { saved: false, error: result?.error || 'Your answers could not be saved. The previous mapping is still in effect.' };
    } catch {
      return { saved: false, error: 'Your answers could not be saved. Check your connection and try again.' };
    }
  }, [state.dataStore.config, updateConfig]);

  return { rows, needsAnswer, save, canEdit: canManageMembers, decidedBy: supabaseUser?.id };
}
