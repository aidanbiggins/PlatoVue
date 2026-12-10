import React from 'react';
import { Lightbulb, ChevronDown, ChevronUp, CheckCircle, ArrowDownRight } from 'lucide-react';
import type { Recommendation, ConstraintType } from '../../../types/onTrackPlanTypes';
import { addUTCDays, formatUTCDate, toUTCDateOnly } from '../../../types/onTrackPlanTypes';
import { Button } from '../../common/controls';

const DEFAULT_ACCENT = 'hsl(var(--info))';

const ACCENT_MAP: Record<ConstraintType, string> = {
  'recruiter-capacity': 'hsl(var(--warning))',
  'hm-responsiveness': 'hsl(var(--destructive))',
  'panel-debrief-capacity': 'hsl(var(--info))',
  'pipeline-volume': 'hsl(var(--success))',
};

interface PrimaryRecommendationCardProps {
  primary: Recommendation;
  alternatives: Recommendation[];
  currentEtaP75?: Date | null;
}

export function PrimaryRecommendationCard({ primary, alternatives, currentEtaP75 }: PrimaryRecommendationCardProps) {
  const [showAlternatives, setShowAlternatives] = React.useState(false);
  const alternativesId = `${React.useId()}-alternatives`;
  // A recommendation with no measured stage constraint (e.g. a req that has
  // overrun its benchmark) carries no constraint accent.
  const accent = accentFor(primary.constraintType);

  return (
    <div className="space-y-3">
      <RecommendationCard rec={primary} accent={accent} isPrimary currentEtaP75={currentEtaP75} />

      {alternatives.length > 0 && (
        <div>
          <Button
            variant="ghost"
            onClick={() => setShowAlternatives(!showAlternatives)}
            aria-expanded={showAlternatives}
            aria-controls={alternativesId}
            icon={showAlternatives ? ChevronUp : ChevronDown}
            className="px-0"
          >
            {showAlternatives ? 'Hide' : 'Show'} {alternatives.length} alternative{alternatives.length > 1 ? 's' : ''}
          </Button>

          {showAlternatives && (
            <div id={alternativesId} className="space-y-2 mt-2">
              {alternatives.map((alt, i) => (
                <RecommendationCard
                  key={i}
                  rec={alt}
                  accent={accentFor(alt.constraintType)}
                  isPrimary={false}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** How far a lever moves the 75% confidence date, in words ("12 days sooner"). */
export function etaDeltaPhrase(etaDeltaDays: number): string {
  const daysMoved = Math.abs(etaDeltaDays);
  return `${daysMoved} day${daysMoved === 1 ? '' : 's'} ${etaDeltaDays < 0 ? 'sooner' : 'later'}`;
}

/** Confidence reads as a word, not a lowercase enum value. */
function confidenceWord(confidence: string): string {
  return confidence.charAt(0).toUpperCase() + confidence.slice(1);
}

function accentFor(constraintType: ConstraintType | null): string {
  return constraintType ? ACCENT_MAP[constraintType] ?? DEFAULT_ACCENT : DEFAULT_ACCENT;
}

function RecommendationCard({
  rec,
  accent,
  isPrimary,
  currentEtaP75,
}: {
  rec: Recommendation;
  accent: string;
  isPrimary: boolean;
  currentEtaP75?: Date | null;
}) {
  // Compute projected new ETA if current ETA is available
  const projectedEta = currentEtaP75 && rec.etaDeltaDaysP75
    ? addUTCDays(toUTCDateOnly(currentEtaP75), rec.etaDeltaDaysP75)
    : null;

  const etaDelta = rec.etaDeltaDaysP75;
  const etaPillVariant: 'positive' | 'negative' | 'neutral' =
    etaDelta < 0 ? 'positive' : etaDelta > 0 ? 'negative' : 'neutral';
  const daysPhrase = etaDeltaPhrase(etaDelta);
  // The effect of an action is the date it moves the hire to, not a signed
  // day count — and an action that moves it by nothing says so in words. The
  // line names its anchor: levers are measured on the 75% confidence date,
  // while "projected" on this page is the median date.
  const etaLine = etaDelta === 0
    ? 'Does not change the 75% confidence date'
    : projectedEta && currentEtaP75
      ? `75% confidence date ${formatUTCDate(toUTCDateOnly(currentEtaP75))} → ${formatUTCDate(projectedEta)}, ${daysPhrase}`
      : `Moves the 75% confidence date ${daysPhrase}`;

  return (
    <div
      className="glass-panel p-4"
      style={{ borderLeftWidth: 4, borderLeftColor: accent }}
    >
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex-1 min-w-0 flex items-start gap-2">
          <Lightbulb className="w-4 h-4 text-warning mt-0.5 shrink-0" />
          <div>
            <p className={`font-medium ${isPrimary ? 'text-base' : 'text-sm'}`}>{rec.action}</p>
            <p className="text-sm text-muted-foreground mt-1">{rec.why}</p>
          </div>
        </div>
      </div>

      <p
        data-testid="rec-eta-line"
        className={`text-sm mt-3 ${
          etaPillVariant === 'positive' ? 'text-success'
            : etaPillVariant === 'negative' ? 'text-destructive'
            : 'text-muted-foreground'
        }`}
      >
        {etaLine}
      </p>

      <div className="flex flex-wrap gap-2 mt-3">
        <MetaPill label="Cost" value={rec.cost} variant="neutral" />
        <MetaPill label="Effect" value={rec.timeToEffect} variant="neutral" />
        <MetaPill label="Confidence" value={confidenceWord(rec.confidence)} variant="neutral" />
      </div>

      {rec.feasibilityImpact && (
        <div className="flex items-center gap-1.5 mt-2 text-sm">
          {rec.feasibilityImpact.fixed ? (
            <>
              <CheckCircle className="w-3.5 h-3.5 text-success shrink-0" />
              <span className="text-success">Fixes {rec.feasibilityImpact.constraintLabel} bottleneck</span>
            </>
          ) : (
            <>
              <ArrowDownRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
              <span className="text-muted-foreground">Reduces {rec.feasibilityImpact.constraintLabel} gap</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function MetaPill({ label, value, variant }: { label: string; value: string; variant: 'positive' | 'negative' | 'neutral' }) {
  const variantClasses = {
    positive: 'text-success bg-success/10 border-success/30',
    negative: 'text-destructive bg-destructive/10 border-destructive/30',
    neutral: 'text-muted-foreground bg-muted/40 border-border',
  };
  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border ${variantClasses[variant]}`}>
      {label}: <span className="capitalize">{value}</span>
    </span>
  );
}
