/**
 * ScenarioOutputPanelV2
 *
 * Main container for displaying scenario results.
 * V2 version using glass-panel, Tailwind tokens, and lucide-react icons.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { OctagonAlert, XCircle, Quote, ArrowRightCircle } from 'lucide-react';
import { LabelTitle, SectionTitle } from '../../HeadingsV2';
import { EmptyStateV2 } from '../../EmptyStateV2';
import { Button } from '../../../common/controls';
import { MobileSection } from '../../MobileSection';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import { DeltasCardV2 } from './DeltasCardV2';
import { BottlenecksCardV2 } from './BottlenecksCardV2';
import { ActionPlanCardV2 } from './ActionPlanCardV2';
import { ConfidenceCardV2 } from './ConfidenceCardV2';
import { CitationsDrawerV2 } from './CitationsDrawerV2';
import { GenerateActionPlanButtonV2 } from '../actions/GenerateActionPlanButtonV2';
import { ExplainForExecsButtonV2 } from '../actions/ExplainForExecsButtonV2';
import { ScenarioOutput } from '../../../../types/scenarioTypes';
import { NA } from '../../format';
import { useMask } from '../../../../contexts/DataMaskingContext';
import { getPathFromTab } from '../../../../routes/routes';
import type { TabType } from '../../../../routes/routes';
import { InAppLink } from '../../common/InAppLink';
import { EntityLink } from '../../common/EntityLink';
import { PlanVerdict } from '../../plan/PlanVerdict';
import { buildScenarioVerdict } from './scenarioVerdict';
import type { DeepLink } from '../../../../types/scenarioTypes';

interface ScenarioOutputPanelV2Props {
  output: ScenarioOutput;
  scenarioMeta: { title: string; icon: LucideIcon };
  datasetId: string;
  /**
   * A phone: Explain for execs and View citations live in the page header's
   * ⋯ menu, so the result card leads with Add to action queue alone.
   */
  hideHeaderTools?: boolean;
  /** The citations drawer, opened by the page (controlled when given). */
  citationsOpen?: boolean;
  onCitationsOpenChange?: (open: boolean) => void;
  /** Runs once the citations drawer has closed. */
  onCitationsAfterClose?: () => void;
}

/**
 * Team utilization change. A delta that is not a finite number (no capacity on
 * record, so no divisor) has no percentage to show: render "—", never "Infinity%".
 */
function UtilizationDeltaRow({ delta }: { delta: number }) {
  const known = Number.isFinite(delta);
  // Colour follows the number the reader sees: a change that rounds to 0% is
  // no change, not a red one.
  const pct = known ? Math.round(delta * 100) : 0;
  return (
    <div className="flex justify-between text-sm">
      <span className="text-muted-foreground">Team utilization change</span>
      <span
        className={`tabular-nums ${
          !known ? 'text-muted-foreground' : pct > 0 ? 'text-destructive' : pct < 0 ? 'text-success' : 'text-foreground'
        }`}
      >
        {known ? `${pct > 0 ? '+' : ''}${pct}%` : NA}
      </span>
    </div>
  );
}

/**
 * Related views, opened inside the app. A raw <a href> reloaded the whole page
 * (and with it the data and this run). 44px tall on a phone.
 */
function RelatedViewLinks({ links }: { links: DeepLink[] }) {
  const navigate = useNavigate();
  return (
    <div className="space-y-2">
      {links.map((link, idx) => {
        // Routes come from routes.tsx. Building "/<tab>" by hand sent
        // every one of these links to the Command Center.
        const query = new URLSearchParams(link.params).toString();
        const href = `${getPathFromTab(link.tab as TabType)}${query ? `?${query}` : ''}`;
        return (
          <InAppLink
            key={idx}
            onClick={() => navigate(href)}
            className="group flex w-full items-start p-2 no-underline hover:no-underline hover:bg-muted/30 rounded-lg md:min-h-[44px]"
          >
            <ArrowRightCircle
              size={16}
              className="mr-2 mt-0.5 shrink-0 text-primary group-hover:translate-x-0.5 transition-transform"
              aria-hidden="true"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-foreground group-hover:text-primary transition-colors">
                {link.label}
              </span>
              <small className="block text-muted-foreground">{link.rationale}</small>
            </span>
          </InAppLink>
        );
      })}
    </div>
  );
}

/** "Sep 29, 2026, 11:01 PM" — the moment the scenario ran, in the reader's time. */
const formatGeneratedAt = (d: Date) =>
  d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export function ScenarioOutputPanelV2({
  output,
  scenarioMeta,
  datasetId,
  hideHeaderTools = false,
  citationsOpen,
  onCitationsOpenChange,
  onCitationsAfterClose,
}: ScenarioOutputPanelV2Props) {
  const [ownCitationsOpen, setOwnCitationsOpen] = useState(false);
  const showCitations = citationsOpen ?? ownCitationsOpen;
  const setShowCitations = (open: boolean) => {
    if (citationsOpen === undefined) setOwnCitationsOpen(open);
    onCitationsOpenChange?.(open);
  };
  // Real names, pseudonymized when the user turns privacy mode on.
  const { mask } = useMask();
  // On a phone a fold is a bare row, as on Overview and Offers, and what it
  // opens is the card; wider screens keep the panel around the section.
  const isMobile = useIsMobile();
  const panelClass = isMobile ? 'min-w-0' : 'glass-panel p-4';
  const foldCard = (body: React.ReactNode) => (isMobile ? <div className="glass-panel p-4">{body}</div> : body);

  // Names also appear inside composed sentences ("Reassign X to Dana Lee"),
  // so privacy mode has to reach into those strings too.
  const personNames = output.person_names;
  const maskNames = useCallback(
    (text: string) =>
      (personNames ?? []).reduce(
        (acc, name) => (name ? acc.split(name).join(mask(name)) : acc),
        text
      ),
    [personNames, mask]
  );
  // The answer first: the engine's own verdict, read off this run.
  const verdict = useMemo(() => buildScenarioVerdict(output, maskNames), [output, maskNames]);
  const answer = (
    <PlanVerdict
      status={verdict.status}
      statusLabel={verdict.statusLabel}
      headline={verdict.headline}
      detail={verdict.detail}
      trust={verdict.trust}
      next={verdict.next}
      className="mb-0"
    />
  );

  // Check if scenario is blocked
  if (output.blocked) {
    return (
      <div className="mt-4 space-y-4">
      {answer}
      <div className="glass-panel p-6">
        <div className="text-center py-8">
          <EmptyStateV2
            className="py-0 pb-4"
            icon={OctagonAlert}
            tone="danger"
            title="Cannot run scenario"
            description={output.blocked.reason}
          />

          {output.blocked.missing_data.length > 0 && (
            <div className="text-left mt-4">
              <LabelTitle className="mb-3 pb-2 border-b border-border/50">Missing data</LabelTitle>
              <ul className="space-y-2">
                {output.blocked.missing_data.map((item, idx) => (
                  <li key={idx} className="flex items-start">
                    <XCircle size={16} className="text-destructive mr-2 mt-0.5 shrink-0" />
                    <span>
                      <strong className="text-foreground">{item.field}:</strong>{' '}
                      <span className="text-muted-foreground">{item.description}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {output.blocked.fix_instructions.length > 0 && (
            <div className="text-left mt-4">
              <LabelTitle className="mb-3 pb-2 border-b border-border/50">To fix</LabelTitle>
              <ul className="list-decimal pl-5 space-y-1">
                {output.blocked.fix_instructions.map((instruction, idx) => (
                  <li key={idx} className="text-muted-foreground">
                    {instruction}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
      </div>
    );
  }

  // A short action plan leaves a tall hole beside the right column; with three
  // or fewer actions the plan takes the full width and the supporting cards
  // sit in a row beneath it.
  const singleColumn = output.action_plan.length <= 3;
  const recruiterImpacts = output.resource_impact
    ? output.resource_impact.recruiter_impacts.filter((r) => r.status_change !== 'NO_CHANGE')
    : [];

  return (
    <div className="mt-4 space-y-4">
      {answer}

      {/* Header: what ran, when, and what to do with it (the verdict badge is in the answer above) */}
      <div className="glass-panel p-4 md:p-5">
        <div className="flex flex-col lg:flex-row lg:justify-between lg:items-start gap-3 mb-3">
          <div className="min-w-0">
            <SectionTitle>{maskNames(output.scenario_name)}</SectionTitle>
            <p className="text-muted-foreground text-sm mt-1">
              Generated {formatGeneratedAt(output.generated_at)}
            </p>
          </div>
          <div className="flex flex-wrap items-start gap-2 lg:justify-end">
            <GenerateActionPlanButtonV2 actions={output.action_plan} datasetId={datasetId} />
            {!hideHeaderTools && (
              <>
                <ExplainForExecsButtonV2 output={output} />
                <Button variant="secondary" icon={Quote} onClick={() => setShowCitations(true)}>
                  View citations ({output.citations.length.toLocaleString()})
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Deltas summary */}
        <DeltasCardV2 deltas={output.deltas} className="mt-4 border-t border-border/50 pt-4" />
      </div>

      {/* Main content: two columns when the action plan is long enough to fill one */}
      <div className={`grid grid-cols-1 gap-4 ${singleColumn ? '' : 'lg:grid-cols-12'}`}>
        <div className={`space-y-4 ${singleColumn ? '' : 'lg:col-span-7'}`}>
          {/* Bottlenecks */}
          {output.bottlenecks.length > 0 && <BottlenecksCardV2 bottlenecks={output.bottlenecks} />}

          {/* Action Plan */}
          {output.action_plan.length > 0 && (
            <ActionPlanCardV2 actions={output.action_plan} transformText={maskNames} />
          )}
        </div>

        <div className={singleColumn ? 'grid grid-cols-1 gap-4 items-start lg:grid-cols-[repeat(auto-fit,minmax(18rem,1fr))]' : 'space-y-4 lg:col-span-5'}>
          {/* Resource Impact */}
          {output.resource_impact && (
            <div className={panelClass}>
              <MobileSection
                id="scenario-resource-impact"
                title="Resource impact"
                summary={`${output.resource_impact.recruiter_impacts.length} ${output.resource_impact.recruiter_impacts.length === 1 ? 'recruiter' : 'recruiters'}`}
                desktopHeader
              >
              {foldCard(<div className="space-y-2">
                <UtilizationDeltaRow delta={output.resource_impact.team_utilization_delta} />

                {recruiterImpacts.length > 0 && (
                  <div className="mt-3">
                    <small className="text-muted-foreground">Per-recruiter impact</small>
                    <div className="mt-2 space-y-1">
                      {recruiterImpacts
                        .slice(0, 5)
                        .map((impact) => (
                          <div key={impact.recruiter_id} className="flex justify-between text-sm">
                            <span className="text-foreground"><EntityLink kind="recruiter" id={impact.recruiter_id} from="Scenarios">{mask(impact.recruiter_name)}</EntityLink></span>
                            <span
                              className={
                                impact.status_change === 'BECOMES_OVERLOADED'
                                  ? 'text-destructive'
                                  : 'text-success'
                              }
                            >
                              {impact.status_change === 'BECOMES_OVERLOADED'
                                ? 'Overloaded'
                                : 'Available'}
                            </span>
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>)}
              </MobileSection>
            </div>
          )}

          {/* Confidence */}
          <ConfidenceCardV2 confidence={output.confidence} />

          {/* Deep Links */}
          {output.deep_links.length > 0 && (
            <div className={panelClass}>
              <MobileSection
                id="scenario-related-views"
                title="Related views"
                summary={`${output.deep_links.length} ${output.deep_links.length === 1 ? 'view' : 'views'}`}
                desktopHeader
              >
              {foldCard(<RelatedViewLinks links={output.deep_links} />)}
              </MobileSection>
            </div>
          )}
        </div>
      </div>

      {/* Citations drawer */}
      <CitationsDrawerV2
        citations={output.citations}
        show={showCitations}
        onClose={() => setShowCitations(false)}
        onAfterClose={onCitationsAfterClose}
      />
    </div>
  );
}

export default ScenarioOutputPanelV2;
