/**
 * ReqHealthDrawerV2
 *
 * Unified slide-in drawer showing requisition health, Oracle prediction, and Pre-Mortem analysis.
 * V2 version using GlassDrawer and Tailwind tokens.
 */

import React from 'react';
import { Link, useInRouterContext, useLocation, useNavigate } from 'react-router-dom';
import { rolePath } from '../../../routes/entityPaths';
import { getAllNavItems } from '../../navigation/navStructure';
import { useRetainedOverlayValue } from '../../common/overlay/useRetainedOverlayValue';
import { GlassDrawer, STAT_LABEL } from '../../common';
import { LogoSpinner } from '../../common/LogoSpinner';
import { Badge, Button, Notice, type ControlTone } from '../../common/controls';
import { RoleHealthMetrics } from '../../../types/forecastingTypes';
import { ForecastResult, SimulationParameters } from '../../../services/probabilisticEngine';
import {
  PreMortemResult,
  getRiskBandClasses,
  getFailureModeLabel,
} from '../../../types/preMortemTypes';
import type { StageMappingConfig } from '../../../types/config';
import { OracleConfidenceWidgetV2 } from './OracleConfidenceWidgetV2';
import { EmptyStateTitle, LabelTitle } from '../HeadingsV2';
import { Candidate } from '../../../types';
import { NA } from '../format';
import { PIPELINE_COLUMNS } from '../../../services/openReqStageVisibility';
import { humanizeId } from '../assistant/answerFormat';
import { useMask } from '../../../contexts/DataMaskingContext';
import { ReqNumberLink } from '../../common/ReqNumberText';
import { InAppLink } from '../common/InAppLink';
import { EntityLink } from '../common/EntityLink';
import type { Requisition, Event, User } from '../../../types/entities';
import { FORECAST_STATUS_LABEL, type ForecastRow, type ForecastStatus } from '../../../services/forecastRowsService';

/** Section header — one look for every block inside the overlay family. */
const SECTION_HEADER = 'mb-3 pb-2 border-b border-border/50';

/** A stage chip's name: Open Req Status's column label, else the id in words (an unmapped ATS name stays as is). */
function stageChipLabel(stage: string): string {
  return PIPELINE_COLUMNS.find(column => column.key === stage)?.label ?? humanizeId(stage);
}
// Status colours, one map per scale (the shared Badge carries the look).
const HEALTH_TONE: Record<string, ControlTone> = { 'on-track': 'success', 'at-risk': 'warning', 'off-track': 'destructive' };
const VELOCITY_TONE: Record<string, ControlTone> = { improving: 'success', stable: 'neutral', declining: 'warning', stalled: 'destructive' };
const RISK_TONE: Record<string, ControlTone> = { HIGH: 'destructive', MED: 'warning', LOW: 'success' };
const FORECAST_STATUS_TONE: Record<ForecastStatus, ControlTone> = { 'on-track': 'success', 'at-risk': 'warning', 'no-target-date': 'neutral', pending: 'neutral' };
// Health actions say urgent / important; the pre-mortem says P0 (blocks) / P1 (slows) / P2 (informational).
const PRIORITY_TONE: Record<string, ControlTone> = { urgent: 'destructive', high: 'destructive', critical: 'destructive', P0: 'destructive', important: 'warning', medium: 'warning', P1: 'warning' };
const PRIORITY_BORDER: Record<string, string> = { urgent: 'border-l-destructive', high: 'border-l-destructive', critical: 'border-l-destructive', P0: 'border-l-destructive', important: 'border-l-warning', medium: 'border-l-warning', P1: 'border-l-warning' };
function getPriorityStyles(priority: string): { tone: ControlTone; borderClass: string } {
  return { tone: PRIORITY_TONE[priority] ?? 'neutral', borderClass: PRIORITY_BORDER[priority] ?? 'border-l-border' };
}

/** Who acts, in words: the health engine's and the pre-mortem's owner keys. */
const OWNER_LABELS: Record<string, string> = {
  recruiter: 'Recruiter',
  RECRUITER: 'Recruiter',
  hm: 'Hiring manager',
  HIRING_MANAGER: 'Hiring manager',
  ops: 'TA ops',
  TA_OPS: 'TA ops',
};
const ownerLabel = (owner: string) => OWNER_LABELS[owner] ?? owner;

/** "HIGH" / "MED" / "LOW" as a sentence-case badge. */
const RISK_BAND_WORDS: Record<string, string> = { HIGH: 'High', MED: 'Medium', LOW: 'Low' };

/** A lowercase engine word ("stalled") as the start of a sentence-case label. */
const sentenceWord = (word: string) => word ? word.charAt(0).toUpperCase() + word.slice(1) : word;

/**
 * The role page for this req, as the Evidence drawer links it: the drawer
 * closes first, then the page opens carrying where the reader came from.
 * Nothing outside a router (component tests render the drawer bare).
 */
function RolePageLink({ reqId, onLeave }: { reqId: string; onLeave: () => void }) {
  return useInRouterContext() ? <RolePageLinkInRouter reqId={reqId} onLeave={onLeave} /> : null;
}

function RolePageLinkInRouter({ reqId, onLeave }: { reqId: string; onLeave: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <InAppLink
      onClick={() => {
        const fromLabel = getAllNavItems().find(item => item.route === location.pathname)?.label;
        onLeave();
        navigate(rolePath(reqId), { state: { from: `${location.pathname}${location.search}`, ...(fromLabel ? { fromLabel } : {}) } });
      }}
    >
      Role page
    </InAppLink>
  );
}

/** A name in the drawer that opens its page: the drawer closes first, as the Role page link does. A name that is not a link leaves the drawer open. */
function LeaveWith({ onLeave, children }: { onLeave: () => void; children: React.ReactNode }) {
  return <span onClickCapture={(e) => { if (e.target instanceof Element && e.target.closest('button')) onLeave(); }}>{children}</span>;
}

interface ReqHealthDrawerV2Props {
  isOpen: boolean;
  onClose: () => void;
  healthData: RoleHealthMetrics | null | undefined;
  forecast: ForecastResult | null;
  forecastLoading?: boolean;
  forecastError?: string | null;
  onRetryForecast?: () => void;
  preMortem: PreMortemResult | null | undefined;
  simulationParams?: SimulationParameters | null;
  pipelineCandidates?: Candidate[];
  reqId?: string;
  /** This req's cohort conversion rates, per canonical stage (0-1). */
  observedRates?: Record<string, number>;
  /** Global conversion rates used as the shrinkage prior, per canonical stage (0-1). */
  priorRates?: Record<string, number>;
  /** The org's ATS stage mapping — the Oracle widget resolves stage entries with it. */
  stageMapping: StageMappingConfig;
  /** The On-track plan is on (onTrackPlanV1): the header links to this req's backward plan. */
  onTrackPlanEnabled?: boolean;
  /** The requisition: its number links to the Greenhouse job, as in every other req drawer. */
  requisition?: Pick<Requisition, 'req_id' | 'req_number'> | null;
  /** "Today" for the forecast: the data date. Defaults to now. */
  asOf?: Date;
  /** The req's verdict and target (the one on-track rule), shown first. */
  forecastRow?: ForecastRow;
  /** Rows for the capacity-aware forecast (recruiter and HM throughput). */
  events?: Event[];
  requisitions?: Requisition[];
  users?: User[];
  allCandidates?: Candidate[];
}

export function ReqHealthDrawerV2(props: ReqHealthDrawerV2Props) {
  const retained = useRetainedOverlayValue(props.isOpen && props.healthData ? props : null);
  return retained ? <ReqHealthContent key={retained.reqId} {...retained} isOpen={props.isOpen} onClose={props.onClose} /> : null;
}

function ReqHealthContent({
  isOpen,
  onClose,
  healthData,
  forecast,
  forecastLoading = false,
  forecastError,
  onRetryForecast,
  preMortem,
  simulationParams,
  pipelineCandidates = [],
  reqId,
  observedRates,
  priorRates,
  stageMapping,
  onTrackPlanEnabled = false,
  requisition,
  asOf,
  forecastRow,
  events,
  requisitions,
  users,
  allCandidates,
}: ReqHealthDrawerV2Props) {
  const { mask } = useMask();
  const [forecastStartDate] = React.useState(() => asOf ?? new Date());

  if (!healthData) return null;

  return (
    <GlassDrawer
      open={isOpen}
      title={healthData.reqTitle}
      subtitle="Requisition"
      // The way back to Greenhouse and to the role, as the Open Req drawer has it.
      description={(
        <span className="inline-flex flex-wrap items-center gap-x-3">
          {requisition && <ReqNumberLink req={requisition} />}
          {(healthData.hiringManagerName || healthData.recruiterName) && (
            <span className="text-muted-foreground">
              {healthData.hiringManagerName && <>HM <LeaveWith onLeave={onClose}><EntityLink kind="hm" id={healthData.hiringManagerId} from="Forecasting" className="text-muted-foreground">{mask(healthData.hiringManagerName, 'name')}</EntityLink></LeaveWith></>}
              {healthData.hiringManagerName && healthData.recruiterName && ' · '}
              {healthData.recruiterName && <>Recruiter <LeaveWith onLeave={onClose}><EntityLink kind="recruiter" id={healthData.recruiterId} from="Forecasting" className="text-muted-foreground">{mask(healthData.recruiterName, 'name')}</EntityLink></LeaveWith></>}
            </span>
          )}
          {requisition && <RolePageLink reqId={requisition.req_id} onLeave={onClose} />}
        </span>
      )}
      onClose={onClose}
      size="md"
    >
      {/* Status Badges */}
      {/* The verdict first (the one on-track rule); the health score is a driver beside it. */}
      <div className="flex gap-2 items-center flex-wrap">
        {forecastRow && (
          <Badge tone={FORECAST_STATUS_TONE[forecastRow.status]}>{FORECAST_STATUS_LABEL[forecastRow.status]}</Badge>
        )}
        <Badge tone={HEALTH_TONE[healthData.healthStatus] ?? 'neutral'} title="Health score, 0–100: pace, pipeline depth and recent activity. A driver, not the verdict.">Health score {healthData.healthScore}</Badge>
        <Badge tone={VELOCITY_TONE[healthData.velocityTrend] ?? 'neutral'}>{sentenceWord(healthData.velocityTrend)} velocity</Badge>
        {preMortem && (
          <Badge tone={RISK_TONE[preMortem.risk_band] ?? 'neutral'}>
            {sentenceWord(RISK_BAND_WORDS[preMortem.risk_band] ?? preMortem.risk_band.toLowerCase())} risk
          </Badge>
        )}
      </div>

      {onTrackPlanEnabled && reqId && (
        <Link
          to={`/plan/on-track?req=${encodeURIComponent(reqId)}`}
          className="inline-flex min-h-[44px] items-center text-sm text-primary underline underline-offset-2 hover:text-primary/80"
        >
          Plan backward from the target date ›
        </Link>
      )}

      {/* Oracle Widget - Primary Feature */}
      {/* Render Oracle when simulationParams is available - it computes its own baselineForecast */}
      {/* The forecast prop is a fallback only; Oracle's baselineForecast takes precedence */}
      {forecastLoading ? (
        <div role="status" className="rounded-xl border border-border/50 bg-muted/30 p-5">
          <LogoSpinner size={32} message="Calculating this role’s forecast…" layout="stacked" />
        </div>
      ) : forecastError ? (
        <Notice
          tone="warning"
          role="alert"
          action={onRetryForecast ? <Button onClick={onRetryForecast}>Retry forecast</Button> : undefined}
        >
          {forecastError}
        </Notice>
      ) : simulationParams ? (
        <div>
          {/* No placeholder forecast: a stand-in dated "today" rendered as a real
              P50 fill date. The Oracle computes its own baseline from
              simulationParams and shows an empty state when there is none. */}
          <OracleConfidenceWidgetV2
            forecast={forecast}
            startDate={forecastStartDate}
            simulationParams={simulationParams}
            pipelineCandidates={pipelineCandidates}
            reqId={reqId}
            observedRates={observedRates}
            priorRates={priorRates}
            stageMapping={stageMapping}
            events={events}
            requisitions={requisitions}
            users={users}
            allCandidates={allCandidates}
            recruiterId={healthData.recruiterId || undefined}
            hmId={healthData.hiringManagerId || undefined}
          />
        </div>
      ) : (
        <div className="p-4 rounded-lg bg-muted/30 border border-border/50 text-center text-muted-foreground">
          <LogoSpinner size={32} message="Running fill forecast..." layout="stacked" />
        </div>
      )}

      {/* Pre-Mortem Risk Analysis */}
      {preMortem && (
        <div>
          <LabelTitle className={SECTION_HEADER}>Risk analysis</LabelTitle>

          {/* Risk Score Card */}
          <div className="p-3 bg-muted/30 border border-border/50 rounded-lg mb-3">
            <div className="flex items-center gap-4">
              <div className="text-center">
                <div className={`${STAT_LABEL} mb-1`}>Risk</div>
                <div
                  className={`tabular-nums text-4xl font-bold leading-none ${getRiskBandClasses(preMortem.risk_band).text}`}
                >
                  {preMortem.risk_score}
                </div>
              </div>
              <div className="flex-1">
                <div
                  className={`p-3 rounded-lg border-l-[3px] ${getRiskBandClasses(preMortem.risk_band).bg} ${getRiskBandClasses(preMortem.risk_band).border}`}
                  style={{ borderLeftWidth: '3px' }}
                >
                  <div className={`${STAT_LABEL} mb-0.5`}>Primary failure mode</div>
                  <div
                    className={`font-medium ${getRiskBandClasses(preMortem.risk_band).text}`}
                  >
                    {/* A low-risk role with no factor of concern has no failure mode to name. */}
                    {preMortem.failure_mode === 'UNKNOWN' && preMortem.risk_band === 'LOW' ? 'None found' : getFailureModeLabel(preMortem.failure_mode)}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Risk Drivers */}
          {preMortem.top_drivers && preMortem.top_drivers.length > 0 && (
            <div className="mb-3">
              <div className={`${STAT_LABEL} mb-2`}>Risk drivers</div>
              <div className="flex flex-col gap-2">
                {preMortem.top_drivers.slice(0, 3).map((driver, i) => {
                  const { tone, borderClass } = getPriorityStyles(driver.severity);
                  return (
                    <div
                      key={i}
                      className={`p-3 bg-muted/30 rounded-lg border-l-[3px] ${borderClass}`}
                    >
                      <div className="flex justify-between items-start">
                        <div className="flex-1">
                          <div className="text-sm font-medium text-foreground mb-1">
                            {driver.description}
                          </div>
                          {/* The evidence line only when it says more than the title. */}
                          {driver.evidence.description && driver.evidence.description.trim() !== driver.description.trim() && (
                            <div className="text-sm text-muted-foreground">
                              {driver.evidence.description}
                            </div>
                          )}
                        </div>
                        <div className="text-right ml-3">
                          <Badge tone={tone}>{sentenceWord(driver.severity)}</Badge>
                          <div className="text-xs text-muted-foreground mt-1">
                            {Math.round(driver.weight)}% weight
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Key Metrics */}
      <div>
        <LabelTitle className={SECTION_HEADER}>Metrics</LabelTitle>
        <div className="p-3 bg-muted/30 border border-border/50 rounded-lg">
          <div className="flex flex-col gap-3 text-sm">
            <div className="flex justify-between gap-2">
              <span className={STAT_LABEL}>Days open</span>
              <span className="tabular-nums text-foreground">
                {healthData.daysOpen !== null ? `${healthData.daysOpen}d` : NA}
                <span className="text-muted-foreground ml-1">
                  (benchmark: {healthData.benchmarkTTF}d)
                </span>
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className={STAT_LABEL}>Pipeline depth</span>
              <span className={`tabular-nums ${healthData.pipelineGap !== null && healthData.pipelineGap < 0 ? 'text-destructive' : 'text-foreground'}`}>
                {healthData.currentPipelineDepth}
                {healthData.pipelineGap !== null && <span className="ml-1">
                  ({healthData.pipelineGap >= 0 ? '+' : ''}
                  {healthData.pipelineGap} vs benchmark)
                </span>}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className={STAT_LABEL}>Last activity</span>
              {healthData.daysSinceActivity !== null ? (
                <span className={`tabular-nums ${healthData.daysSinceActivity > 7 ? 'text-warning' : 'text-foreground'}`}>
                  {healthData.daysSinceActivity}d ago
                </span>
              ) : (
                <span className="tabular-nums text-muted-foreground">{NA}</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Pipeline by Stage */}
      {healthData.candidatesByStage &&
        Object.keys(healthData.candidatesByStage).length > 0 && (
          <div>
            <LabelTitle className={SECTION_HEADER}>Pipeline by stage</LabelTitle>
            <div className="flex gap-2 flex-wrap">
              {Object.entries(healthData.candidatesByStage).map(([stage, count]) => (
                <div key={stage} className="px-3 py-2 bg-muted/30 border border-border/50 rounded-lg text-center">
                  <div className="tabular-nums font-bold text-lg text-foreground">{count}</div>
                  <div className={STAT_LABEL}>{stageChipLabel(stage)}</div>
                </div>
              ))}
            </div>
          </div>
        )}

      {/* Recommended Actions */}
      <div>
        <LabelTitle className={SECTION_HEADER}>Recommended actions</LabelTitle>

        {healthData.actionRecommendations && healthData.actionRecommendations.length > 0 ? (
          <div className="flex flex-col gap-2">
            {healthData.actionRecommendations.map((action, i) => {
              const { tone, borderClass } = getPriorityStyles(action.priority);
              return (
                <div
                  key={`health-${i}`}
                  className={`p-3 bg-muted/30 rounded-lg border-l-[3px] ${borderClass}`}
                >
                  <div className="flex items-start gap-2">
                    <Badge tone={tone}>{sentenceWord(action.priority)}</Badge>
                    <div className="flex-1">
                      <div className="text-sm font-medium text-foreground">{action.action}</div>
                      <div className="text-sm text-muted-foreground mt-1">
                        {action.expectedImpact}
                        <span className="text-primary ml-2">({ownerLabel(action.owner)})</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Pre-Mortem interventions */}
            {preMortem?.recommended_interventions &&
              preMortem.recommended_interventions.length > 0 &&
              preMortem.recommended_interventions.slice(0, 2).map((intervention, i) => {
                const { tone, borderClass } = getPriorityStyles(intervention.priority);
                return (
                  <div
                    key={`pm-${i}`}
                    className={`p-3 bg-muted/30 rounded-lg border-l-[3px] ${borderClass}`}
                  >
                    <div className="flex items-start gap-2">
                      <Badge tone={tone}>{sentenceWord(intervention.priority)}</Badge>
                      <div className="flex-1">
                        <div className="text-sm font-medium text-foreground">{intervention.title}</div>
                        <div className="text-sm text-muted-foreground mt-1">
                          {intervention.description}
                          <span className="text-primary ml-2">({ownerLabel(intervention.owner_type)})</span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
          </div>
        ) : preMortem?.recommended_interventions &&
          preMortem.recommended_interventions.length > 0 ? (
          <div className="flex flex-col gap-2">
            {preMortem.recommended_interventions.map((intervention, i) => {
              const { tone, borderClass } = getPriorityStyles(intervention.priority);
              return (
                <div
                  key={i}
                  className={`p-3 bg-muted/30 rounded-lg border-l-[3px] ${borderClass}`}
                >
                  <div className="flex items-start gap-2">
                    <Badge tone={tone}>{sentenceWord(intervention.priority)}</Badge>
                    <div className="flex-1">
                      <div className="text-sm font-medium text-foreground">{intervention.title}</div>
                      <div className="text-sm text-muted-foreground mt-1">
                        {intervention.description}
                        <span className="text-primary ml-2">({ownerLabel(intervention.owner_type)})</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div>
            <EmptyStateTitle className="text-sm mb-1">No action recommended</EmptyStateTitle>
            <p className="text-xs text-muted-foreground">This requisition is on track.</p>
          </div>
        )}
      </div>
    </GlassDrawer>
  );
}

export default ReqHealthDrawerV2;
