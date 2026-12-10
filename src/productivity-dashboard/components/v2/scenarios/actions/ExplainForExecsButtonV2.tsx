/**
 * ExplainForExecsButtonV2
 *
 * Triggers BYOK AI narration for scenario output.
 * Shows deterministic fallback when AI is unavailable.
 * V2 version using glass-panel and Tailwind tokens.
 *
 * The narration lives in `useExplainForExecs`, so a phone's page header can
 * offer it from its ⋯ menu: the button and the menu item drive one summary.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, FileText } from 'lucide-react';
import { ScenarioOutput } from '../../../../types/scenarioTypes';
import {
  generateExecNarration,
  generateDeterministicNarration,
  isNarrationAvailable,
  ScenarioNarrationOutput,
} from '../../../../services/scenarioNarrationService';
import { useAi } from '../../../../contexts/AiContext';
import type { AiProviderConfig } from '../../../../types/aiTypes';
import { SectionTitle } from '../../HeadingsV2';
import { Badge, Button } from '../../../common/controls';
import { GlassDrawer } from '../../../common/overlay/GlassDrawer';

interface ExplainForExecsButtonV2Props {
  output: ScenarioOutput;
}

/**
 * The executive summary of one scenario run: `toggle` is the button's tap
 * (write it, then show or hide it), `open` shows the summary drawer at once,
 * writing it inside the drawer when there is none yet (a menu item, whose
 * tap leaves no button to show progress on). Render `panel` once. The
 * caller hands in the AI config (the user's loaded API keys).
 */
export function useExplainForExecs(output: ScenarioOutput | null, aiConfig: AiProviderConfig | null, onAfterClose?: () => void) {
  const [isLoading, setIsLoading] = useState(false);
  const [narration, setNarration] = useState<ScenarioNarrationOutput | null>(null);
  const [showNarration, setShowNarration] = useState(false);
  const [usedFallback, setUsedFallback] = useState(false);
  const requestVersion = useRef(0);
  useEffect(() => {
    requestVersion.current += 1;
    setNarration(null);
    setShowNarration(false);
    setIsLoading(false);
    return () => { requestVersion.current += 1; };
  }, [output, aiConfig]);

  const aiAvailable = isNarrationAvailable(aiConfig);

  const generate = async () => {
    if (!output) return;
    setIsLoading(true);
    setUsedFallback(false);
    const version = ++requestVersion.current;

    try {
      if (aiAvailable && aiConfig) {
        // Try AI narration
        const result = await generateExecNarration(output, aiConfig);
        if (requestVersion.current !== version) return;
        setNarration(result);
      } else {
        // Use deterministic fallback
        const result = generateDeterministicNarration(output);
        setNarration(result);
        setUsedFallback(true);
      }
      setShowNarration(true);
    } catch (error) {
      if (requestVersion.current !== version) return;
      console.error('Narration error:', error);
      // Fall back to deterministic
      const result = generateDeterministicNarration(output);
      setNarration(result);
      setUsedFallback(true);
      setShowNarration(true);
    } finally {
      if (requestVersion.current === version) setIsLoading(false);
    }
  };

  const toggle = async () => {
    if (narration) {
      // Toggle existing narration
      setShowNarration(!showNarration);
      return;
    }
    await generate();
  };

  const open = () => {
    setShowNarration(true);
    if (!narration && !isLoading) void generate();
  };

  const panel = narration || (showNarration && isLoading) ? (
    <NarrationPanel
      open={showNarration}
      narration={narration}
      onClose={() => setShowNarration(false)}
      onAfterClose={onAfterClose}
      usedFallback={usedFallback}
    />
  ) : null;

  return { toggle, open, isLoading, narration, showNarration, aiAvailable, panel };
}

export function ExplainForExecsButtonV2({ output }: ExplainForExecsButtonV2Props) {
  // Get aiConfig from dashboard context - this has the user's loaded API keys
  const { aiConfig } = useAi();
  const { toggle, isLoading, narration, showNarration, aiAvailable, panel } = useExplainForExecs(output, aiConfig);

  return (
    <>
      <Button
        variant="secondary"
        loading={isLoading}
        icon={isLoading ? undefined : narration ? FileText : Sparkles}
        onClick={toggle}
      >
        {isLoading ? (
          'Generating…'
        ) : narration ? (
          showNarration ? (
            'Hide summary'
          ) : (
            'Show summary'
          )
        ) : (
          <>
            Explain for execs
            {!aiAvailable && (
              <Badge tone="neutral" className="ml-1">
                Deterministic
              </Badge>
            )}
          </>
        )}
      </Button>

      {panel}
    </>
  );
}

interface NarrationPanelProps {
  open: boolean;
  usedFallback: boolean;
  /** Null while it is still being written (opened from a menu). */
  narration: ScenarioNarrationOutput | null;
  onClose: () => void;
  onAfterClose?: () => void;
}

function NarrationPanel({ open, narration, onClose, onAfterClose, usedFallback }: NarrationPanelProps) {
  return (
    <GlassDrawer open={open} title="Executive summary" description={usedFallback ? 'A plain-English summary based on your scenario data.' : 'An AI-assisted summary. Check the scenario assumptions before sharing.'} onClose={onClose} onAfterClose={onAfterClose} size="md">
      {!narration ? (
        <p className="text-sm text-muted-foreground" role="status">Writing the summary…</p>
      ) : (
        <>
          {/* Headline - the bottom line */}
          <SectionTitle className="mb-3">{narration.headline}</SectionTitle>

          {/* Key findings - simple bullets, no citations visible */}
          <ul className="list-disc pl-5 space-y-1 mb-3">
            {narration.bullets.map((bullet, idx) => (
              <li key={idx} className="text-foreground">
                {bullet.text}
              </li>
            ))}
          </ul>

          {/* Ask - what decision is needed */}
          {narration.asks.length > 0 && (
            <div className="p-3 rounded-lg bg-accent/10 text-accent mb-3">
              <strong>Decision needed:</strong> {narration.asks[0]}
            </div>
          )}

          {/* Caveat - subtle note at bottom */}
          {narration.caveats.length > 0 && (
            <p className="text-sm text-muted-foreground italic">{narration.caveats[0]}</p>
          )}
        </>
      )}
    </GlassDrawer>
  );
}

export default ExplainForExecsButtonV2;
