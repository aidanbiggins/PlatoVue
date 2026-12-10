// Loading operation dispatch wrappers
// Extracted from useDashboardContext.tsx — thin useCallback wrappers around dispatch.

import { useCallback } from 'react';
import { LoadingState, OperationPhase } from '../types';
import type { DashboardAction } from './useDashboardContext';

export function useLoadingOperations(dispatch: React.Dispatch<DashboardAction>) {
  const startOperation = useCallback((id: string, phase: OperationPhase, label: string, total: number) => {
    dispatch({ type: 'START_OPERATION', payload: { id, phase, label, total } });
  }, [dispatch]);

  const updateOperation = useCallback((id: string, current: number, total?: number) => {
    dispatch({ type: 'UPDATE_OPERATION', payload: { id, current, total } });
  }, [dispatch]);

  const completeOperation = useCallback((id: string) => {
    dispatch({ type: 'COMPLETE_OPERATION', payload: { id } });
  }, [dispatch]);

  const failOperation = useCallback((id: string, error: string) => {
    dispatch({ type: 'FAIL_OPERATION', payload: { id, error } });
  }, [dispatch]);

  const clearOperations = useCallback(() => {
    dispatch({ type: 'CLEAR_OPERATIONS' });
  }, [dispatch]);

  const setDataReady = useCallback((flags: Partial<LoadingState>) => {
    dispatch({ type: 'SET_DATA_READY', payload: flags });
  }, [dispatch]);

  return { startOperation, updateOperation, completeOperation, failOperation, clearOperations, setDataReady };
}
