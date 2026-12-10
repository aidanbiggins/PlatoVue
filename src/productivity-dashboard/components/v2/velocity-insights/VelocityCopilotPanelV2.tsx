'use client';

/**
 * VelocityCopilotPanelV2 - AI-powered insights panel for the Velocity tab
 * V2 Version - Uses Tailwind tokens and glass-panel styling
 * Design aligned with Control Tower tab patterns
 */

import React, { useState, useCallback, useMemo, useEffect } from 'react';
import {
  VelocityFactPack,
  AICopilotInsight,
  DraftMessage
} from '../../../types/velocityCopilotTypes';
import { VelocityMetrics, Requisition, Candidate, Event, MetricFilters, VelocityInsight } from '../../../types';
import type { StageMappingConfig } from '../../../types/config';
import { AiProviderConfig } from '../../../types/aiTypes';
import { ActionItem } from '../../../types/actionTypes';
import { TinyLabel, EmptyStateTitle, PanelTitle, LabelTitle } from '../HeadingsV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { GlassModal, Button, Badge, Notice, type ControlTone } from '../../common';
import { useClipboardFeedback } from '../../../hooks/useClipboardFeedback';
import { useIsMobile } from '../../../hooks/useIsMobile';
import {
  buildVelocityFactPack,
  generateAIInsights,
  generateDeterministicSummary,
  generateDraftMessage,
  generateDeterministicDraftMessage
} from '../../../services/velocityCopilotService';
import {
  getCitationLabel,
  shouldCollapseCitations,
  getCitationsSummary
} from '../../../services/citationLabelService';
import { getChartDataForInsight, ChartData } from '../../../services/insightChartService';
import { MiniChartV2 } from './MiniChartsV2';
import {
  Sparkles,
  MessageSquare,
  Copy,
  ChevronDown,
  RotateCcw,
  TrendingUp,
  Calculator,
  Check,
  CheckCircle,
  ArrowRight,
  Loader2
} from 'lucide-react';

/**
 * What an insight is, for "already sent to the action queue": its title and
 * citations. The quick analysis re-runs on every fact-pack change and mints
 * new ids each time, so an id-keyed set forgot what had been queued.
 */
function insightActionKey(insight: AICopilotInsight): string {
  return `${insight.title}|${insight.citations.join(',')}`;
}

interface VelocityCopilotPanelV2Props {
  metrics: VelocityMetrics;
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  filters: MetricFilters;
  aiConfig?: AiProviderConfig | null;
  onAddToActionQueue?: (action: ActionItem) => void;
  onViewEvidence?: (insight: VelocityInsight) => void;
  /** Callback when copilot insights change - allows parent to access P0/P1/P2 insights */
  onInsightsChange?: (insights: AICopilotInsight[]) => void;
  /** Tenant stage mapping, so bottleneck stages carry canonical names. */
  stageMapping?: StageMappingConfig;
}

type Severity = 'P0' | 'P1' | 'P2';

/**
 * The app's one priority vocabulary (ActionsPanelSection): P0 blocks, P1
 * slows, P2 informs. The group carries the mark once; the insights inside it
 * do not repeat it.
 */
const SEVERITY_GROUP: Record<Severity, { label: string; tone: ControlTone; meaning: string }> = {
  P0: { label: 'Blocking', tone: 'destructive', meaning: 'Blocks execution' },
  P1: { label: 'Risks', tone: 'warning', meaning: 'Slows execution' },
  P2: { label: 'Optimizations', tone: 'neutral', meaning: 'Informational' },
};

/** Words the citation labels spell in capitals on purpose. */
const CITATION_ACRONYMS = new Set(['TTF', 'HM', 'SLA', 'TA', 'ATS']);

/**
 * A citation label as a phrase inside a sentence. The citation service names
 * fact-pack paths in Title Case ("Zombie Reqs", "Decay Start Day"); the page
 * is sentence case, so the label is recased here, where it is shown, and
 * acronyms keep their capitals ("median time to fill (TTF)").
 */
function citationPhrase(citation: string): string {
  return getCitationLabel(citation)
    .split(' ')
    .map(word => {
      // The fallback label title-cases path segments, so "ttf" arrives as "Ttf".
      const bare = word.replace(/[^A-Za-z]/g, '');
      return CITATION_ACRONYMS.has(bare.toUpperCase()) ? word.replace(bare, bare.toUpperCase()) : word.toLowerCase();
    })
    .join(' ');
}

/**
 * What an insight was calculated from, as one quiet line. Past three sources
 * the line collapses to a count that opens the evidence instead.
 */
function CitationsLine({
  citations,
  onViewEvidence
}: {
  citations: string[];
  onViewEvidence: () => void;
}) {
  if (citations.length === 0) return null;

  if (shouldCollapseCitations(citations)) {
    return (
      <Button variant="ghost" size="sm" className="sm:ml-auto" onClick={onViewEvidence}>
        Based on {getCitationsSummary(citations)}
      </Button>
    );
  }

  return (
    <p className="px-3 sm:px-0 sm:ml-auto text-xs text-muted-foreground">
      Based on{' '}
      {citations.map((citation, idx) => (
        <React.Fragment key={idx}>
          {idx > 0 && ', '}
          <span title={citation}>{citationPhrase(citation)}</span>
        </React.Fragment>
      ))}
    </p>
  );
}

// AI Insight Card component - with inline visualization
function AIInsightCard({
  insight,
  chartData,
  onCreateAction,
  onDraftMessage,
  onViewEvidence,
  createdActionIds
}: {
  insight: AICopilotInsight;
  chartData: ChartData;
  onCreateAction: (insight: AICopilotInsight) => void;
  onDraftMessage: (insight: AICopilotInsight) => void;
  onViewEvidence: (insight: AICopilotInsight) => void;
  createdActionIds: Set<string>;
}) {
  const isActionCreated = createdActionIds.has(insightActionKey(insight));
  const nextStep = insight.recommended_actions[0];

  // One row in the group's list: no box, no rail, no repeated severity. The
  // claim carries the number and the next step follows it; why it matters
  // now is in the Evidence drawer ("Why this matters"). The chart sits beside
  // it on a wide screen and under it on a phone, where a 140px column would
  // squeeze the sentence.
  return (
    <li className="py-4 first:pt-2">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <LabelTitle>{insight.title}</LabelTitle>
          <p className="mt-1 text-sm text-foreground leading-relaxed">{insight.claim}</p>
          {nextStep && (
            <p className="mt-2 flex items-start gap-1.5 text-xs font-medium text-foreground leading-relaxed">
              <ArrowRight className="w-3.5 h-3.5 mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              {nextStep}
            </p>
          )}
        </div>

        {chartData.type !== 'none' && (
          <div className="shrink-0">
            <MiniChartV2 data={chartData} width={140} height={55} />
          </div>
        )}
      </div>

      {/* Quiet actions: text buttons, left edge on the text above. */}
      <div className="mt-2 -ml-3 flex flex-wrap items-center gap-x-1">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onCreateAction(insight)}
          disabled={isActionCreated}
          icon={isActionCreated ? Check : undefined}
          data-testid="create-action-btn"
        >
          {isActionCreated ? 'Added to actions' : 'Add to actions'}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onDraftMessage(insight)}
          data-testid="draft-message-btn"
        >
          Draft message
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onViewEvidence(insight)}
          data-testid="view-evidence-btn"
        >
          Evidence
        </Button>
        <CitationsLine citations={insight.citations} onViewEvidence={() => onViewEvidence(insight)} />
      </div>
    </li>
  );
}

// Draft Message Modal — the overlay-system centered shell.
function DraftMessageModal({
  isOpen,
  onClose,
  draftMessage,
  isLoading
}: {
  isOpen: boolean;
  onClose: () => void;
  draftMessage: DraftMessage | null;
  isLoading: boolean;
}) {
  const { copy, copied, error } = useClipboardFeedback(draftMessage);
  return (
    <GlassModal
      open={isOpen}
      title="Draft message"
      size="md"
      onClose={onClose}
      icon={<MessageSquare className="w-5 h-5 text-accent" />}
      footer={
        draftMessage && !isLoading ? (
          <Button
            variant="primary"
            icon={Copy}
            onClick={() => copy(draftMessage.body)}
            fullWidthOnMobile
          >
            {copied ? 'Copied' : 'Copy'}
          </Button>
        ) : undefined
      }
    >
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <span role="status" className="sr-only">{copied ? 'Draft copied to clipboard' : ''}</span>
      {isLoading ? (
        <div className="space-y-3" aria-label="Generating draft">
          <div className="h-3 w-24 rounded bg-muted animate-pulse" />
          <div className="h-4 w-1/2 rounded bg-muted animate-pulse" />
          <div className="h-24 w-full rounded bg-muted animate-pulse" />
        </div>
      ) : draftMessage ? (
        <>
          <div>
            <TinyLabel className="mb-1">Channel</TinyLabel>
            <div className="text-foreground text-sm">
              {draftMessage.channel === 'slack' ? 'Slack' : 'Email'}
            </div>
          </div>

          {draftMessage.subject && (
            <div>
              <TinyLabel className="mb-1">Subject</TinyLabel>
              <div className="text-foreground text-sm">
                {draftMessage.subject}
              </div>
            </div>
          )}

          <div>
            <TinyLabel className="mb-1">Message</TinyLabel>
            <div className="p-3 rounded bg-muted/30 border border-border text-foreground text-sm whitespace-pre-wrap leading-relaxed">
              {draftMessage.body}
            </div>
          </div>
        </>
      ) : (
        <EmptyStateTitle className="text-center">No draft available</EmptyStateTitle>
      )}
    </GlassModal>
  );
}

// Collapsible Severity Group Component
function SeverityGroup({
  severity,
  insights,
  factPack,
  onCreateAction,
  onDraftMessage,
  onViewEvidence,
  createdActionIds,
  defaultExpanded = false
}: {
  severity: 'P0' | 'P1' | 'P2';
  insights: AICopilotInsight[];
  factPack: VelocityFactPack;
  onCreateAction: (insight: AICopilotInsight) => void;
  onDraftMessage: (insight: AICopilotInsight) => void;
  onViewEvidence: (insight: AICopilotInsight) => void;
  createdActionIds: Set<string>;
  defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  if (insights.length === 0) return null;

  const group = SEVERITY_GROUP[severity];

  // The severity mark is the badge, once, on the group. The header is a plain
  // row on the panel surface: no tint, no border, no coloured chevron.
  return (
    <section className="py-2">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        title={`${severity}: ${group.meaning.toLowerCase()}`}
        className="w-[calc(100%+1rem)] min-h-[44px] -mx-2 px-2 flex items-center gap-2 text-left rounded-lg transition-colors hover:bg-muted/30 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <Badge tone={group.tone} className="tabular-nums">{severity}</Badge>
        <span className="text-sm font-medium text-foreground">{group.label}</span>
        <span className="text-sm text-muted-foreground tabular-nums">{insights.length.toLocaleString()}</span>
        <ChevronDown
          className={`ml-auto w-4 h-4 text-muted-foreground transition-transform ${expanded ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {expanded && (
        <ul className="divide-y divide-border/60">
          {insights.map(insight => (
            <AIInsightCard
              key={insight.id}
              insight={insight}
              chartData={getChartDataForInsight(insight, factPack)}
              onCreateAction={onCreateAction}
              onDraftMessage={onDraftMessage}
              onViewEvidence={onViewEvidence}
              createdActionIds={createdActionIds}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

// Main Copilot Panel Component
export function VelocityCopilotPanelV2({
  metrics,
  requisitions,
  candidates,
  events,
  filters,
  aiConfig,
  onAddToActionQueue,
  onViewEvidence,
  onInsightsChange,
  stageMapping
}: VelocityCopilotPanelV2Props) {
  const isMobile = useIsMobile();
  const [isLoading, setIsLoading] = useState(false);
  const [insights, setInsights] = useState<AICopilotInsight[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<'ai' | 'deterministic' | null>(null);
  const [createdActionIds, setCreatedActionIds] = useState<Set<string>>(new Set());

  // Draft message state
  const [draftModalOpen, setDraftModalOpen] = useState(false);
  const [draftMessage, setDraftMessage] = useState<DraftMessage | null>(null);
  const [isDraftLoading, setIsDraftLoading] = useState(false);

  // Build fact pack (memoized)
  const factPack = useMemo(() => {
    return buildVelocityFactPack(metrics, requisitions, candidates, events, filters, stageMapping);
  }, [metrics, requisitions, candidates, events, filters, stageMapping]);

  // Check if AI is available (has config with API key)
  const hasAI = Boolean(aiConfig?.apiKey);

  // Track if we've auto-generated to avoid repeated calls
  const [hasAutoGenerated, setHasAutoGenerated] = useState(false);

  // Generate AI insights
  const handleGenerateAI = useCallback(async () => {
    if (!aiConfig?.apiKey) return;

    setIsLoading(true);
    setError(null);
    setSource('ai');

    try {
      const response = await generateAIInsights(factPack, aiConfig);
      if (response.error) {
        setError(response.error);
        setInsights([]);
      } else {
        setInsights(response.insights);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate insights');
      setInsights([]);
    } finally {
      setIsLoading(false);
    }
  }, [aiConfig, factPack]);

  // Generate deterministic summary
  const handleGenerateDeterministic = useCallback(() => {
    setIsLoading(true);
    setError(null);
    setSource('deterministic');

    try {
      const summary = generateDeterministicSummary(factPack);
      setInsights(summary.insights);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate summary');
      setInsights([]);
    } finally {
      setIsLoading(false);
    }
  }, [factPack]);

  // Auto-generate AI insights when AI is enabled and there's data to analyze
  const hasData = factPack.sample_sizes.total_reqs > 0 || factPack.sample_sizes.total_offers > 0;

  // Gated on where the insights came from, not on the panel being empty: the
  // quick analysis fills it on arrival, and a key that loads after mount (the
  // vault is fetched) must still get its AI run.
  useEffect(() => {
    if (hasAI && !hasAutoGenerated && !isLoading && source !== 'ai' && hasData) {
      setHasAutoGenerated(true);
      handleGenerateAI();
    }
  }, [hasAI, hasAutoGenerated, isLoading, source, hasData, handleGenerateAI]);

  // With no AI key, the quick analysis fills the panel on arrival. It is the
  // deterministic summary (local arithmetic on the fact pack, no network), so
  // it re-runs whenever the fact pack changes and never goes stale against
  // the filters. An AI provider is never called from here.
  useEffect(() => {
    if (hasAI) return;
    if (hasData) {
      handleGenerateDeterministic();
    } else {
      setInsights([]);
      setSource(null);
    }
  }, [hasAI, hasData, handleGenerateDeterministic]);

  // Notify parent when insights change (for Decision Brief)
  useEffect(() => {
    onInsightsChange?.(insights);
  }, [insights, onInsightsChange]);

  // Create action from AI insight
  const handleCreateAction = useCallback((insight: AICopilotInsight) => {
    if (!onAddToActionQueue) return;
    if (createdActionIds.has(insightActionKey(insight))) return;

    const actionItem: ActionItem = {
      // Insight ids are stable per kind; each action made from one is its own.
      action_id: `ai_copilot_${insight.id}_${Date.now()}`,
      action_type: 'PROCESS_OPTIMIZATION',
      owner_type: 'TA_OPS',
      owner_id: 'velocity_copilot',
      owner_name: 'Velocity Copilot',
      // `general` is the repo's sentinel for an action not tied to one req —
      // `UnifiedActionQueue` and `ActionDetailDrawer` both hide the req line on
      // it, and `askFactPackService` maps it back to null. The old 'N/A' string
      // slipped past those guards and rendered as a fake req id.
      req_id: ((insight.deep_link_params?.filter as { req_ids?: string[] })?.req_ids?.[0]) || 'general',
      title: insight.title,
      priority: insight.severity,
      due_in_days: insight.severity === 'P0' ? 3 : insight.severity === 'P1' ? 7 : 14,
      due_date: new Date(Date.now() + (insight.severity === 'P0' ? 3 : insight.severity === 'P1' ? 7 : 14) * 24 * 60 * 60 * 1000),
      created_at: new Date(),
      status: 'OPEN',
      evidence: {
        kpi_key: insight.citations[0] || 'velocity_copilot',
        explain_provider_key: 'velocity_copilot',
        short_reason: `${insight.claim} Citations: ${insight.citations.join(', ')}`
      },
      recommended_steps: insight.recommended_actions
    };

    onAddToActionQueue(actionItem);
    setCreatedActionIds(prev => new Set(prev).add(insightActionKey(insight)));
  }, [onAddToActionQueue, createdActionIds]);

  // Draft message
  const handleDraftMessage = useCallback(async (insight: AICopilotInsight) => {
    setDraftModalOpen(true);
    setIsDraftLoading(true);
    setDraftMessage(null);

    try {
      if (aiConfig?.apiKey) {
        const draft = await generateDraftMessage(insight, 'Hiring Manager', 'slack', aiConfig);
        setDraftMessage(draft);
      } else {
        const draft = generateDeterministicDraftMessage(insight, 'Hiring Manager', 'slack');
        setDraftMessage(draft);
      }
    } catch (err) {
      setDraftMessage({
        channel: 'slack',
        recipient_role: 'Hiring Manager',
        body: `[Error generating draft] ${insight.claim}`,
        insight_context: insight.title
      });
    } finally {
      setIsDraftLoading(false);
    }
  }, [aiConfig]);

  // View evidence - convert AI insight to VelocityInsight format
  const handleViewEvidence = useCallback((insight: AICopilotInsight) => {
    if (!onViewEvidence) return;

    // Extract metric name from first citation
    const firstCitation = insight.citations[0] || '';
    const metricName = firstCitation.split(':')[0]
      ?.replace(/_/g, ' ')
      ?.replace(/\b\w/g, c => c.toUpperCase()) || insight.title;

    // Extract contributing items from deep_link_params
    const rawItems = insight.deep_link_params?.contributing_items as
      Array<{ id: string; title?: string; type: string; value?: string }> | undefined;
    const contributingItems = rawItems?.map(item => ({
      id: item.id,
      title: item.title,
      type: item.type,
      value: item.value
    }));

    const velocityInsight: VelocityInsight = {
      type: insight.severity === 'P0' ? 'warning' : insight.severity === 'P1' ? 'warning' : 'info',
      title: insight.title,
      description: insight.claim,
      metric: metricName,
      evidence: insight.citations.join(', '),
      sampleSize: insight.deep_link_params?.sample_size as number | undefined,
      soWhat: insight.why_now,
      nextStep: insight.recommended_actions[0],
      confidence: insight.severity === 'P0' ? 'HIGH' : insight.severity === 'P1' ? 'MED' : 'LOW',
      contributingItems: contributingItems
    };

    onViewEvidence(velocityInsight);
  }, [onViewEvidence]);

  return (
    <div className="glass-panel p-4 mb-4" data-testid="velocity-copilot-panel">
      {/* Single live region for async status (always mounted so changes are announced) */}
      <div role="status" aria-live="polite" className="sr-only" data-testid="velocity-copilot-status">
        {isLoading
          ? 'Analyzing velocity data'
          : error
            ? `Velocity analysis failed: ${error}`
            : insights.length > 0
              ? `Velocity analysis complete. ${insights.length} insights.`
              : ''}
      </div>

      {/* Header: the title and its count, and where the insights came from. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-1">
        <div className="flex items-center gap-2">
          <PanelTitle>Velocity insights</PanelTitle>
          {insights.length > 0 && !isLoading && (
            <Badge tone="neutral" className="tabular-nums">{insights.length.toLocaleString()}</Badge>
          )}
        </div>

        <div className="flex items-center gap-3">
          {isLoading ? (
            <span className="text-muted-foreground text-xs flex items-center" aria-hidden="true">
              <Loader2 className="w-4 h-4 animate-spin mr-1" aria-hidden="true" />
              Analyzing...
            </span>
          ) : (
            <>
              {/* Where the insights came from, whether or not a key is set:
                  with one, a quick analysis is still arithmetic on the data. */}
              {source === 'ai' && insights.length > 0 && (
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="velocity-copilot-source">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Written by AI from your data
                </span>
              )}
              {source === 'deterministic' && insights.length > 0 && (
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="velocity-copilot-source">
                  <Calculator className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Calculated from your data
                </span>
              )}
              {/* Over calculated insights the button runs the AI for the
                  first time, so it says that rather than "Refresh". With
                  nothing listed, the empty state below carries that action. */}
              {/* Kept after an error too, so a failed quick analysis never
                  leaves the reader with no way to run the AI. */}
              {hasAI && (source === 'ai' || insights.length > 0 || Boolean(error)) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleGenerateAI}
                  icon={source === 'ai' ? RotateCcw : Sparkles}
                  title={source === 'ai' ? 'Regenerate with AI' : 'Run the AI analysis'}
                  aria-label={source === 'ai' ? 'Regenerate with AI' : 'Run the AI analysis'}
                  data-testid="generate-ai-btn"
                >
                  {source === 'ai' ? 'Refresh' : 'AI analysis'}
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Error state */}
      {error && (
        <Notice tone="danger" compact className="my-3">{error}</Notice>
      )}

      {/* The quick analysis ran and found nothing to call out. */}
      {!isLoading && insights.length === 0 && !error && source === 'deterministic' && (
        <EmptyStateV2
          size="sm"
          className="py-4"
          icon={CheckCircle}
          title="Nothing to flag"
          description="The quick analysis found nothing to call out in this range."
          actions={hasAI ? (
            <Button
              variant="primary"
              onClick={handleGenerateAI}
              icon={Sparkles}
              data-testid="generate-ai-empty-btn"
            >
              AI analysis
            </Button>
          ) : undefined}
        />
      )}

      {/* Empty state */}
      {!isLoading && insights.length === 0 && !error && source !== 'deterministic' && (
        <EmptyStateV2
          size="sm"
          className="py-4"
          icon={TrendingUp}
          title="No insights yet"
          description="Run an analysis to see what is slowing this pipeline down."
          actions={
            <>
              {hasAI && (
                <Button
                  variant="primary"
                  onClick={handleGenerateAI}
                  icon={Sparkles}
                  data-testid="generate-ai-empty-btn"
                >
                  AI analysis
                </Button>
              )}
              <Button
                variant="secondary"
                onClick={handleGenerateDeterministic}
                icon={Calculator}
                data-testid="generate-deterministic-btn"
              >
                Quick analysis
              </Button>
            </>
          }
        />
      )}

      {/* Loading state - inline activity, the shared Loader2 spinner */}
      {isLoading && (
        <div className="flex items-center justify-center gap-2 py-4 text-muted-foreground text-sm" aria-hidden="true">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          <span>Analyzing...</span>
        </div>
      )}

      {/* Insights - grouped by severity with collapsible sections */}
      {!isLoading && insights.length > 0 && (
        <div className="divide-y divide-border">
          {/* P0 Blocking - expanded by default */}
          <SeverityGroup
            severity="P0"
            insights={insights.filter(i => i.severity === 'P0')}
            factPack={factPack}
            onCreateAction={handleCreateAction}
            onDraftMessage={handleDraftMessage}
            onViewEvidence={handleViewEvidence}
            createdActionIds={createdActionIds}
            defaultExpanded={true}
          />

          {/* P1 Risks - folded on a phone, where open they ran a screen long
              and pushed the decay charts the page answers with far down. */}
          <SeverityGroup
            severity="P1"
            insights={insights.filter(i => i.severity === 'P1')}
            factPack={factPack}
            onCreateAction={handleCreateAction}
            onDraftMessage={handleDraftMessage}
            onViewEvidence={handleViewEvidence}
            createdActionIds={createdActionIds}
            defaultExpanded={!isMobile}
          />

          {/* P2 Optimizations - folded: the panel now fills on arrival, and
              the charts below should not sit a screen away behind them. */}
          <SeverityGroup
            severity="P2"
            insights={insights.filter(i => i.severity === 'P2')}
            factPack={factPack}
            onCreateAction={handleCreateAction}
            onDraftMessage={handleDraftMessage}
            onViewEvidence={handleViewEvidence}
            createdActionIds={createdActionIds}
            defaultExpanded={false}
          />
        </div>
      )}

      {/* Draft Message Modal */}
      <DraftMessageModal
        isOpen={draftModalOpen}
        onClose={() => setDraftModalOpen(false)}
        draftMessage={draftMessage}
        isLoading={isDraftLoading}
      />
    </div>
  );
}

// Backwards-compatible alias
export const VelocityCopilotPanel = VelocityCopilotPanelV2;

// Re-export AICopilotInsight type for parent components (Decision Brief)
export type { AICopilotInsight } from '../../../types/velocityCopilotTypes';

export default VelocityCopilotPanelV2;
