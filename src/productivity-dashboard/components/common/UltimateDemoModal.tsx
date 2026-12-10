// Ultimate Demo Modal
// One-click "load the demo dataset" decision, so it uses the centered
// `GlassModal` shell at `sm` (see overlay/README.md "which shell for what").

import React, { useMemo, useCallback } from 'react';
import { Sparkles, Play, Loader2 } from 'lucide-react';
import { DEFAULT_PACK_CONFIG } from '../../types/demoTypes';
import { generateUltimateDemo } from '../../services/ultimateDemoGenerator';
import { GlassModal } from './overlay/GlassModal';
import { BUTTON } from './buttonStyles';

interface UltimateDemoModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLoadDemo: (bundle: ReturnType<typeof generateUltimateDemo>) => void;
  isLoading?: boolean;
}

const DEMO_SEED = 'ultimate-demo-v1';

export function UltimateDemoModal({
  isOpen,
  onClose,
  onLoadDemo,
  isLoading = false,
}: UltimateDemoModalProps) {
  // Pre-generate to show stats
  const previewBundle = useMemo(() => {
    return generateUltimateDemo(DEMO_SEED, DEFAULT_PACK_CONFIG);
  }, []);

  const handleLoad = useCallback(() => {
    onLoadDemo(previewBundle);
  }, [previewBundle, onLoadDemo]);

  return (
    <GlassModal
      open={isOpen}
      title="Load Demo Data"
      size="sm"
      onClose={onClose}
      description="Explore PlatoVue with sample data"
      icon={
        <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-primary/10 text-primary">
          <Sparkles className="w-5 h-5" aria-hidden="true" />
        </div>
      }
      footer={
        <>
          <button
            type="button"
            className={`${BUTTON.secondary} flex-1`}
            onClick={onClose}
            disabled={isLoading}
          >
            Cancel
          </button>
          <button
            type="button"
            className={`${BUTTON.primary} flex-1`}
            onClick={handleLoad}
            disabled={isLoading}
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                Loading...
              </>
            ) : (
              <>
                <Play className="w-4 h-4" aria-hidden="true" />
                Load Demo
              </>
            )}
          </button>
        </>
      }
    >
      <p className="text-sm text-muted-foreground">
        This will load synthetic recruiting data including requisitions, candidates, and events to demonstrate all features.
      </p>

      {/* Quick stats */}
      <div className="grid grid-cols-4 gap-3 p-3 rounded-lg bg-muted/30">
        <DataStat label="Reqs" value={previewBundle.requisitions.length} />
        <DataStat label="Candidates" value={previewBundle.candidates.length} />
        <DataStat label="Events" value={previewBundle.events.length} />
        <DataStat label="Users" value={previewBundle.users.length} />
      </div>
    </GlassModal>
  );
}

// Data stat component
function DataStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="text-center">
      <div className="text-base font-semibold text-foreground tabular-nums">
        {value.toLocaleString()}
      </div>
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
    </div>
  );
}

export default UltimateDemoModal;
