// The dashboard context object, apart from the provider that fills it
// (useDashboardContext.tsx). A component that reads one value from it can
// import this without pulling in the provider's whole import graph: the
// filter bar reads the data window start, and renders in tests and in the
// legacy dashboard without the provider's services.

import { createContext, useContext } from 'react';
import type { DashboardContextType } from './useDashboardContext';
import { AiContext, type AiContextType } from '../contexts/AiContext';

export const DashboardContext = createContext<DashboardContextType | null>(null);

// Facade: composes DashboardContext + AiContext so existing consumers
// that destructure { state, aiConfig, ... } continue to work unchanged.
// New AI-only consumers should use useAi() directly for fewer re-renders.
// It lives here, beside the context object, so a screen that reads the
// dashboard does not pull in the provider's import graph (re-exported from
// useDashboardContext.tsx, where every other import still finds it).
export function useDashboard(): DashboardContextType & AiContextType {
  const dashboard = useContext(DashboardContext);
  if (!dashboard) {
    throw new Error('useDashboard must be used within a DashboardProvider');
  }
  const ai = useContext(AiContext);
  if (!ai) {
    throw new Error('useDashboard must be used within an AiProvider');
  }
  return { ...dashboard, ...ai };
}

/**
 * The first whole day the admin data window loads, or null (no window, or no
 * provider). The master date range never starts before it.
 */
export function useDataWindowStart(): Date | null {
  return useContext(DashboardContext)?.dataWindowStart ?? null;
}

/**
 * What an admin set for this member (pages, locked filters, offer pay), or
 * null: full access, or no provider (a component rendered on its own).
 */
export function useMemberAccess(): import('../services/memberAccessService').MemberAccess | null {
  const access = useContext(DashboardContext)?.state?.memberAccess;
  return access === 'pending' || access === 'error' || access === undefined ? null : access;
}
