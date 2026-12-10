/**
 * ScenarioSelectorV2
 *
 * The Scenarios landing: the three scenarios to choose from, each a card with
 * its name and the way in. What each one models and what you set are behind
 * the section's ? (the page help's sentences); what a run hands back is in the
 * page's ? help.
 * V2 version using glass-panel and Tailwind tokens.
 */

import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { ArrowRight } from 'lucide-react';
import { PanelTitle } from '../HeadingsV2';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { SCENARIOS_PANEL_HELP } from '../../../help/pageHelp';
import { ScenarioId } from '../../../types/scenarioTypes';

interface ScenarioMeta {
  title: string;
  /** The lucide component itself — no string id, no lookup table. */
  icon: LucideIcon;
}

interface ScenarioSelectorV2Props {
  scenarios: Record<ScenarioId, ScenarioMeta>;
  onSelect: (scenarioId: ScenarioId) => void;
}

export function ScenarioSelectorV2({ scenarios, onSelect }: ScenarioSelectorV2Props) {
  const scenarioIds = Object.keys(scenarios) as ScenarioId[];

  return (
    <div className="pt-2">
      <section aria-label="Choose a scenario">
        <SectionHeaderV2 title="Choose a scenario" help={SCENARIOS_PANEL_HELP.chooseScenario} helpLabel="About the three scenarios" />
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {scenarioIds.map((scenarioId) => (
            <ScenarioCard
              key={scenarioId}
              meta={scenarios[scenarioId]}
              onSelect={() => onSelect(scenarioId)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

interface ScenarioCardProps {
  meta: ScenarioMeta;
  onSelect: () => void;
}

/**
 * The whole card is the control, so it stays one button with a visible focus
 * ring. The three scenarios are peers, not statuses, so they share one icon
 * colour instead of being tinted gold / violet / cyan for decoration.
 */
function ScenarioCard({ meta, onSelect }: ScenarioCardProps) {
  const Icon = meta.icon;

  return (
    <button
      type="button"
      className="glass-panel h-full p-4 md:p-5 flex flex-col items-start text-left hover:bg-muted/30 transition-colors group outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      onClick={onSelect}
    >
      {/* Featured icon: a quiet tile, not a bare outline floating on the card. */}
      <span className="mb-3 md:mb-4 flex h-10 w-10 items-center justify-center rounded-lg bg-muted ring-1 ring-border">
        <Icon className="h-5 w-5 text-foreground" aria-hidden="true" />
      </span>
      <PanelTitle>{meta.title}</PanelTitle>
      {/* The footer rule keeps the call to action on one line across the row of cards. */}
      <span className="mt-auto w-full pt-3 md:pt-4">
        <span className="flex items-center min-h-[44px] border-t border-border/60 pt-2 md:pt-3 text-primary">
          <span className="text-sm font-medium">Configure</span>
          <ArrowRight size={16} className="ml-2 group-hover:translate-x-1 transition-transform" aria-hidden="true" />
        </span>
      </span>
    </button>
  );
}

export default ScenarioSelectorV2;
