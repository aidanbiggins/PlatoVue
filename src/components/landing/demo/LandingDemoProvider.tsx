/**
 * The app's context around a demo frame: masking off, the example names,
 * AI off, the screens' compact presentation (no method notes), the
 * dashboard context over the example store, and the shared evidence drawer
 * with its links out turned off (the role page and Greenhouse sit behind
 * sign-in), as are entity names' links (EntityLinksOff). Mounted inside each
 * lazy demo, never in the page shell.
 */
import React, { useContext, useMemo, useState } from 'react';
import { CompactPresentationContext } from '../../../productivity-dashboard/contexts/CompactPresentationContext';
import { StaticMaskingProvider } from '../../../productivity-dashboard/contexts/DataMaskingContext';
import { DemoCandidateNamesContext } from '../../../productivity-dashboard/hooks/useCandidateNames';
import { AiContext, type AiContextType } from '../../../productivity-dashboard/contexts/AiContext';
import { DashboardContext } from '../../../productivity-dashboard/hooks/dashboardContextObject';
import { EvidenceProvider } from '../../../productivity-dashboard/components/v2/evidence/EvidenceProvider';
import { EntityLinksOff } from '../../../productivity-dashboard/components/v2/common/EntityLink';
import { demoModel, type DemoModel } from './demoModel';
import { DemoTodayContext } from './demoClock';

const noop = () => {};
const AI_OFF: AiContextType = { aiConfig: null, setAiConfig: noop, isAiEnabled: false, toggleAiEnabled: noop };

export { DemoTodayContext };

/**
 * The example data as of the moment the page opened (the shell's clock, see
 * demoClock), shared by every demo on it. Without a clock above it (a demo
 * rendered alone) it takes the moment it mounted.
 */
export function useDemoModel(): DemoModel {
  const pageClock = useContext(DemoTodayContext);
  const [mounted] = useState(() => new Date());
  const at = pageClock ?? mounted;
  return useMemo(() => demoModel(at), [at]);
}

export function LandingDemoProvider({ model, children }: { model: DemoModel; children: React.ReactNode }) {
  return (
    <StaticMaskingProvider>
      <DemoCandidateNamesContext.Provider value={model.candidateNames}>
        <AiContext.Provider value={AI_OFF}>
          <CompactPresentationContext.Provider value>
            <DashboardContext.Provider value={model.dashboardStub}>
              <EntityLinksOff><EvidenceProvider pageName="Example data" links={false}>{children}</EvidenceProvider></EntityLinksOff>
            </DashboardContext.Provider>
          </CompactPresentationContext.Provider>
        </AiContext.Provider>
      </DemoCandidateNamesContext.Provider>
    </StaticMaskingProvider>
  );
}
