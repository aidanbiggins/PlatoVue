// AI Context — separated from DashboardContext so AI-only consumers
// (ExplainDrawer, AiSettingsTab, etc.) don't re-render on dashboard state changes.

import React, { createContext, useContext, ReactNode } from 'react';
import { useAiConfig } from '../hooks/useAiConfig';
import { AiProviderConfig } from '../types';

export interface AiContextType {
  aiConfig: AiProviderConfig | null;
  setAiConfig: (config: AiProviderConfig | null) => void;
  isAiEnabled: boolean;
  toggleAiEnabled: () => void;
}

export const AiContext = createContext<AiContextType | null>(null);

export function AiProvider({ children }: { children: ReactNode }) {
  const ai = useAiConfig();
  return <AiContext.Provider value={ai}>{children}</AiContext.Provider>;
}

export function useAi(): AiContextType {
  const context = useContext(AiContext);
  if (!context) {
    throw new Error('useAi must be used within an AiProvider');
  }
  return context;
}
