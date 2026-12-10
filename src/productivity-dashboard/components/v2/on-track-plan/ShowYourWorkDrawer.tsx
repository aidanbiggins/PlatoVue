import React from 'react';
import { FileText } from 'lucide-react';
import { GlassDrawer } from '../../common/GlassDrawer';
import { LabelTitle } from '../HeadingsV2';
import type { ShowYourWork, PlanOverrides } from '../../../types/onTrackPlanTypes';
import { formatUTCDate, STAGE_LABEL_MAP } from '../../../types/onTrackPlanTypes';
import type { User } from '../../../types/entities';
import { Disclosure } from '../../common/controls';
import { EntityLink } from '../common/EntityLink';
import { useMask } from '../../../contexts/DataMaskingContext';
import { SAMPLE_SIZE_KEYS } from '../../../services/onTrackPlanKeys';

/**
 * A sample-size key as the reader says it. The service now writes stage names
 * ("HM Screen duration"); a key still carrying the enum ("HM_SCREEN duration")
 * is mapped here so the drawer never prints one.
 */
export function sampleSizeLabel(key: string): string {
  const m = /^(.+?) duration$/.exec(key);
  if (!m) return key;
  return `${STAGE_LABEL_MAP[m[1]] ?? m[1]} duration`;
}

/**
 * The prior's share of the estimate, in words. 100% means no cohort of
 * similar roles matched and the global benchmark stands in; anything less
 * means the cohort's own closed requisitions carried the rest.
 */
export function priorShareText(priorContribution: number, closedReqsInCohort: number | undefined): { headline: string; detail: string } {
  const pct = Math.round(priorContribution * 100);
  const headline = `Share of the estimate from the global prior: ${pct}%`;
  if (pct >= 100) {
    return {
      headline,
      detail: 'No cohort of similar roles matched, so the global benchmark stands in for all of it.',
    };
  }
  const n = closedReqsInCohort;
  return {
    headline,
    detail: n !== undefined
      ? `The other ${100 - pct}% comes from the ${n} closed ${n === 1 ? 'requisition' : 'requisitions'} in this cohort. A small cohort leans more on the prior.`
      : `The other ${100 - pct}% comes from the closed requisitions in this cohort. A small cohort leans more on the prior.`,
  };
}

interface ShowYourWorkDrawerProps {
  open?: boolean;
  showYourWork: ShowYourWork;
  overrides?: PlanOverrides;
  users?: User[];
  onClose: () => void;
  /** Runs once the drawer has finished closing. */
  onAfterClose?: () => void;
}

/** The recruiter the plan was set to: their page, named as every person label is (masked under Mask data). */
function OverrideRecruiterName({ id, users }: { id: string; users?: User[] }) {
  const { mask } = useMask();
  const name = users?.find(u => u.user_id === id)?.name;
  return <EntityLink kind="recruiter" id={id} from="On-track plan">{name ? mask(name, 'name') : id}</EntityLink>;
}

export function ShowYourWorkDrawer({ open = true, showYourWork, overrides, users, onClose, onAfterClose }: ShowYourWorkDrawerProps) {
  const hasConversionOverrides = Boolean(
    overrides?.conversionRateOverrides && Object.keys(overrides.conversionRateOverrides).length > 0
  );
  const hasDurationOverrides = Boolean(
    overrides?.stageDurationOverrides && Object.keys(overrides.stageDurationOverrides).length > 0
  );
  const hasAnyOverrides =
    Boolean(overrides && (overrides.targetStartDate !== undefined || overrides.recruiterId !== undefined)) ||
    hasConversionOverrides ||
    hasDurationOverrides;

  return (
    <GlassDrawer
      open={open}
      title="Show your work"
      subtitle="On-track plan"
      description="The methodology and the data behind this plan."
      onClose={onClose}
      onAfterClose={onAfterClose}
      size="md"
    >
      <div className="space-y-6">
        {/* Overrides Applied */}
        {hasAnyOverrides && (
          <Section title="Overrides applied">
            <div className="bg-warning/10 border border-warning/20 rounded-lg p-3 space-y-1">
              {overrides?.targetStartDate !== undefined && (
                <p className="text-sm">
                  <span className="text-muted-foreground">Target Start Date:</span>{' '}
                  <span className="tabular-nums">
                    {overrides.targetStartDate ? formatUTCDate(overrides.targetStartDate) : 'Cleared'}
                  </span>
                </p>
              )}
              {overrides?.recruiterId !== undefined && (
                <p className="text-sm">
                  <span className="text-muted-foreground">Recruiter:</span>{' '}
                  <span className="tabular-nums">
                    {overrides.recruiterId
                      ? (
                        <span onClickCapture={(e) => { if (e.target instanceof Element && e.target.closest('button')) onClose(); }}>
                          <OverrideRecruiterName id={overrides.recruiterId} users={users} />
                        </span>
                      )
                      : 'Unassigned'}
                  </span>
                </p>
              )}
              {hasConversionOverrides && (
                <div>
                  <p className="text-sm text-muted-foreground mb-1">Conversion Overrides:</p>
                  <ul className="space-y-1">
                    {Object.entries(overrides?.conversionRateOverrides ?? {}).map(([stage, rate]) => (
                      <li key={`conv-${stage}`} className="text-sm">
                        <span className="text-muted-foreground">{STAGE_LABEL_MAP[stage] ?? stage}:</span>{' '}
                        <span className="tabular-nums">{(rate * 100).toFixed(0)}%</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {hasDurationOverrides && (
                <div>
                  <p className="text-sm text-muted-foreground mb-1">Stage Duration Overrides:</p>
                  <ul className="space-y-1">
                    {Object.entries(overrides?.stageDurationOverrides ?? {}).map(([stage, duration]) => (
                      <li key={`dur-${stage}`} className="text-sm">
                        <span className="text-muted-foreground">{STAGE_LABEL_MAP[stage] ?? stage}:</span>{' '}
                        <span className="tabular-nums">
                          {duration.medianDays !== undefined ? `P50 ${duration.medianDays}d` : ''}{' '}
                          {duration.p75Days !== undefined ? `P75 ${duration.p75Days}d` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-xs text-muted-foreground mt-1">
                These overrides are session-only and affect the plan shown above.
              </p>
            </div>
          </Section>
        )}

        {/* Verdict Logic */}
        <Section title="Verdict logic">
          <p className="text-sm text-muted-foreground">
            <span className="text-sm text-foreground font-medium">On Track</span> if P75 estimated fill date &le; target start date.{' '}
            <span className="text-sm text-foreground font-medium">At Risk</span> if P75 fill date &gt; target start date.{' '}
            P75 (75th percentile) is used to account for typical variability in hiring timelines.
          </p>
        </Section>

        {/* Segment */}
        <Section title="Segment">
          <p className="text-sm">{showYourWork.segment || 'Global benchmark (no matching cohort)'}</p>
        </Section>

        {/* Sample Sizes */}
        <Section title="Sample sizes">
          <dl className="space-y-1">
            {Object.entries(showYourWork.sampleSizes).map(([key, val]) => (
              <div key={key} className="flex justify-between text-sm">
                <dt className="text-xs font-medium text-muted-foreground">{sampleSizeLabel(key)}</dt>
                <dd className="tabular-nums">{val}</dd>
              </div>
            ))}
          </dl>
          {showYourWork.sampleSizes[SAMPLE_SIZE_KEYS.measuredHires] !== undefined && (
            <p className="text-xs text-muted-foreground mt-2">
              Measured hires are the n behind the fill-time estimate, the same count the Hiring blueprint
              shows for this segment. Closed requisitions are the cohort&apos;s size, not that n.
            </p>
          )}
        </Section>

        {/* Prior Contribution */}
        <Section title="Prior contribution">
          <PriorShare
            priorContribution={showYourWork.priorContribution}
            closedReqsInCohort={showYourWork.sampleSizes[SAMPLE_SIZE_KEYS.closedReqs]}
          />
        </Section>

        {/* Model Calibration */}
        {showYourWork.calibration && (
          <Section title="Model calibration">
            <dl className="space-y-1">
              <div className="flex justify-between text-sm">
                <dt className="text-xs font-medium text-muted-foreground">P75 coverage</dt>
                <dd className={`tabular-nums ${
                  showYourWork.calibration.p75Coverage >= 0.70 ? 'text-success' :
                  showYourWork.calibration.p75Coverage >= 0.50 ? 'text-warning' :
                  'text-destructive'
                }`}>
                  {(showYourWork.calibration.p75Coverage * 100).toFixed(0)}%
                </dd>
              </div>
              <div className="flex justify-between text-sm">
                <dt className="text-xs font-medium text-muted-foreground">ETA error (MAE)</dt>
                <dd className="tabular-nums">{showYourWork.calibration.etaMAE.toFixed(0)}d</dd>
              </div>
              <div className="flex justify-between text-sm">
                <dt className="text-xs font-medium text-muted-foreground">Backtest sample</dt>
                <dd className="tabular-nums">n={showYourWork.calibration.sampleSize}</dd>
              </div>
              <div className="flex justify-between text-sm">
                <dt className="text-xs font-medium text-muted-foreground">Lookback</dt>
                <dd className="tabular-nums">{showYourWork.calibration.lookbackDays}d</dd>
              </div>
              <div className="flex justify-between text-sm">
                <dt className="text-xs font-medium text-muted-foreground">Calibration confidence</dt>
                <dd className={`tabular-nums ${
                  showYourWork.calibration.calibrationConfidence === 'high' ? 'text-success' :
                  showYourWork.calibration.calibrationConfidence === 'medium' ? 'text-warning' :
                  'text-destructive'
                }`}>
                  {showYourWork.calibration.calibrationConfidence}
                </dd>
              </div>
            </dl>
            <p className="text-xs text-muted-foreground mt-2">
              Based on backtesting {showYourWork.calibration.sampleSize} closed reqs over the last {showYourWork.calibration.lookbackDays} days
            </p>
          </Section>
        )}

        {/* Conversion Rates */}
        {Object.keys(showYourWork.conversionRates).length > 0 && (
          <Section title="Conversion rates">
            <dl className="space-y-1">
              {Object.entries(showYourWork.conversionRates).map(([stage, rate]) => (
                <div key={stage} className="flex justify-between text-sm">
                  <dt className="text-xs font-medium text-muted-foreground">{STAGE_LABEL_MAP[stage] ?? stage}</dt>
                  <dd className="tabular-nums">{(rate * 100).toFixed(1)}%</dd>
                </div>
              ))}
            </dl>
          </Section>
        )}

        {/* Stage Durations */}
        {Object.keys(showYourWork.stageDurations).length > 0 && (
          <Section title="Stage durations (days)">
            <dl className="space-y-1">
              {Object.entries(showYourWork.stageDurations).map(([stage, dur]) => (
                <div key={stage} className="flex justify-between text-sm">
                  <dt className="text-xs font-medium text-muted-foreground">{STAGE_LABEL_MAP[stage] ?? stage}</dt>
                  <dd className="tabular-nums">P50: {dur.p50}d / P75: {dur.p75}d</dd>
                </div>
              ))}
            </dl>
          </Section>
        )}

        {/* Formulas, priors and notes: the model's own notation, kept for
            the reader who wants it and folded away from the one who does not. */}
        {((showYourWork.formulas && showYourWork.formulas.length > 0) ||
          showYourWork.priorsUsed.length > 0 ||
          showYourWork.notes.length > 0) && (
          <Disclosure summary="Technical details" size="sm">
            <div className="space-y-6 pt-2">
              {showYourWork.formulas && showYourWork.formulas.length > 0 && (
                <Section title="Formulas used">
                  <ul className="list-disc list-inside space-y-1 text-sm text-muted-foreground tabular-nums">
                    {showYourWork.formulas.map((f, i) => <li key={i}>{f}</li>)}
                  </ul>
                </Section>
              )}

              {showYourWork.priorsUsed.length > 0 && (
                <Section title="Priors used">
                  <ul className="list-disc list-inside space-y-1 text-sm text-muted-foreground">
                    {showYourWork.priorsUsed.map((p, i) => <li key={i}>{p}</li>)}
                  </ul>
                </Section>
              )}

              {showYourWork.notes.length > 0 && (
                <Section title="Notes">
                  <ul className="list-disc list-inside space-y-1 text-sm text-muted-foreground">
                    {showYourWork.notes.map((n, i) => <li key={i}>{n}</li>)}
                  </ul>
                </Section>
              )}
            </div>
          </Disclosure>
        )}
      </div>
    </GlassDrawer>
  );
}

function PriorShare({ priorContribution, closedReqsInCohort }: { priorContribution: number; closedReqsInCohort: number | undefined }) {
  const share = priorShareText(priorContribution, closedReqsInCohort);
  return (
    <>
      <p className="text-sm">{share.headline}</p>
      <p className="text-xs text-muted-foreground mt-1">{share.detail}</p>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <LabelTitle className="mb-3 pb-2 border-b border-border/50">{title}</LabelTitle>
      {children}
    </div>
  );
}

interface ShowYourWorkButtonProps {
  onClick: () => void;
}

export function ShowYourWorkButton({ onClick }: ShowYourWorkButtonProps) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors min-h-[44px]"
    >
      <FileText className="w-4 h-4" />
      Show your work
    </button>
  );
}
