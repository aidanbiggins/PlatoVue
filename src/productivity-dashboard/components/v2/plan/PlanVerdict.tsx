/**
 * PlanVerdict — the answer card every Plan page opens with.
 *
 * Plan is one planning loop seen through five tools (Hiring blueprint,
 * Forecasting, On-track plan, Capacity, Scenarios). Each page answers its own
 * question, so each page leads with that answer: one status, one sentence with
 * the numbers, the sample it rests on, and the next move into a sibling tool,
 * carrying the role, req or recruiter in hand.
 *
 *   <PlanVerdict
 *     status="at-risk"
 *     headline="7 of 23 open reqs are at risk or off track"
 *     detail="Thin pipeline is the most common cause."
 *     trust="Benchmarked on 41 closed reqs"
 *     next={[{ label: 'Open the riskiest req in On-track plan', to: '/plan/on-track?req=r1' }]}
 *   />
 *
 * The status is the page's own existing verdict mapped onto four words. This
 * card never computes or thresholds anything; callers pass what their service
 * already returned. Tokens and controls only (Badge, status tones, border).
 */
import React from 'react';
import { ArrowRight } from 'lucide-react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { cn } from '../../../../lib/utils';
import { Badge } from '../../common/controls';
import type { ControlTone } from '../../common/controls/controlStyles';
import { InAppLink } from '../common/InAppLink';

/** The four words every Plan page uses for its verdict. */
export type PlanStatus = 'on-track' | 'at-risk' | 'off-track' | 'unknown';

export const PLAN_STATUS_LABEL: Record<PlanStatus, string> = {
  'on-track': 'On track',
  'at-risk': 'At risk',
  'off-track': 'Off track',
  unknown: 'Not enough data',
};

/** Each status word's tone: the Plan pages' own colours, also used where a page shows one role's plan status (the role page header). */
export const PLAN_STATUS_TONE: Record<PlanStatus, ControlTone> = {
  'on-track': 'success',
  'at-risk': 'warning',
  'off-track': 'destructive',
  unknown: 'neutral',
};

/** Left accent: colour encodes the status, never decoration. */
const STATUS_ACCENT: Record<PlanStatus, string> = {
  'on-track': 'border-l-success',
  'at-risk': 'border-l-warning',
  'off-track': 'border-l-destructive',
  unknown: 'border-l-border',
};

export interface PlanNextStep {
  /** What the link does, as a verb phrase ("Model a team of 4 in Scenarios"). */
  label: string;
  /** An existing in-app path, with the context it carries as query params. */
  to: string;
}

export interface PlanVerdictProps {
  status: PlanStatus;
  /** Overrides the status word when the page's own term is clearer ("Over capacity"). */
  statusLabel?: string;
  /** One sentence that answers the page's question, with its numbers. */
  headline: React.ReactNode;
  /** Beside the status word, on the same line: a state that must not move the card ("With your edits"). */
  tag?: React.ReactNode;
  /** Optional second line: the main driver, or what changes the answer. */
  detail?: React.ReactNode;
  /** Optional figures under the sentence: the answer's few numbers, set large, each opening its rows. */
  figures?: React.ReactNode;
  /** The sample the answer rests on ("Based on 41 closed reqs"). */
  trust?: React.ReactNode;
  /** Next moves into sibling tools. Two or three; more is noise. */
  next?: readonly PlanNextStep[];
  /** Extra control at the right of the card (an export, a switcher). */
  action?: React.ReactNode;
  className?: string;
}

function NextSteps({ steps }: { steps: readonly PlanNextStep[] }) {
  const navigate = useNavigate();
  return (
    <nav aria-label="Next steps" className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-border pt-3 text-sm">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Next</span>
      <ul className="contents">
        {steps.map(step => (
          <li key={step.to + step.label} className="min-w-0">
            <InAppLink tone="primary" onClick={() => navigate(step.to)}>
              <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{step.label}</span>
            </InAppLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function PlanVerdict({ status, statusLabel, tag, headline, detail, figures, trust, next, action, className }: PlanVerdictProps) {
  // Next links need a router; component tests render pages bare.
  const inRouter = useInRouterContext();
  const steps = inRouter ? next ?? [] : [];
  return (
    <section
      aria-label="Answer"
      className={cn('glass-panel mb-4 space-y-3 border-l-4 p-4 md:p-5', STATUS_ACCENT[status], className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={PLAN_STATUS_TONE[status]}>{statusLabel ?? PLAN_STATUS_LABEL[status]}</Badge>
            {tag}
          </div>
          <p className="text-base font-semibold leading-snug text-foreground md:text-lg">{headline}</p>
          {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
          {!figures && trust && <p className="text-xs text-muted-foreground">{trust}</p>}
        </div>
        {action && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{action}</div>}
      </div>
      {figures && <div className="border-t border-border pt-4">{figures}</div>}
      {figures && trust && <p className="text-xs text-muted-foreground">{trust}</p>}
      {steps.length > 0 && <NextSteps steps={steps} />}
    </section>
  );
}

/**
 * The query string a Next link carries. Drops empty values so a link never
 * prefills a form with "".
 */
export function planHref(path: string, params: Record<string, string | null | undefined> = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value);
  }
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}

export default PlanVerdict;
