// V2 Component Exports
import React from 'react';
import { DashboardProvider } from '../../hooks/useDashboardContext';
import { AiProvider } from '../../contexts/AiContext';
import { DataMaskingProvider } from '../../contexts/DataMaskingContext';
import { AppLayoutV2 as AppLayoutV2Inner } from './AppLayoutV2';

// Core Components
export { KPICardV2 } from './KPICardV2';
export { BottleneckPanelV2 } from './BottleneckPanelV2';
export { RequisitionsTableV2 } from './RequisitionsTableV2';
export { TeamCapacityPanelV2 } from './TeamCapacityPanelV2';
export { PipelineFunnelV2 } from './PipelineFunnelV2';

// Navigation
export { AppSidebar } from './AppSidebar';
export type { TabId } from './AppSidebar';

// Tab components are NOT re-exported here — they are lazy-loaded by AppLayoutV2.
// Type-only exports are safe (erased at runtime, don't affect bundles).
export type { DiagnoseSubView } from './DiagnoseTabV2';
export type { PlanSubView } from './PlanTabV2';
export type { SettingsSubView } from './SettingsTabV2';

// Inner component (without providers)
export { AppLayoutV2Inner };

// App Layout with providers for standalone use
export function AppLayoutV2() {
  return (
    <AiProvider>
      <DashboardProvider>
        <DataMaskingProvider>
          <AppLayoutV2Inner />
        </DataMaskingProvider>
      </DashboardProvider>
    </AiProvider>
  );
}

// Types
export * from './types';
