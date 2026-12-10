'use client';

import React, { useEffect, useState } from 'react';
import { SETTINGS_TILE_HELP } from './kpiTileHelp';
import { CalendarClock, Lock } from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import { fetchPilotMetrics, type PilotMetrics } from '../../services/pilotMetricsService';
import { EmptyStateV2 } from './EmptyStateV2';
import { KPICardV2 } from './KPICardV2';
import { MobileKpiGrid } from './MobileKpiGrid';
import { SettingsSection } from './SettingsSection';
import { Button, Disclosure, Notice } from '../common/controls';
import { formatPct, NA } from './format';
import { UsageSection } from './UsageSection';

const PLANNING_EVIDENCE = 'A count of capacity-planning sessions recorded in PlatoVue. It is product usage, not recruiting data: there are no candidates behind it.';

function LoadingSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="glass-panel p-4 md:p-5 h-16" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 md:gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="glass-panel p-4 h-24" />
        ))}
      </div>
      <div className="glass-panel p-4 md:p-5 h-32" />
    </div>
  );
}

function EmptyState({ onNavigateToCapacity }: { onNavigateToCapacity?: () => void }) {
  return (
    <EmptyStateV2
      className="glass-panel px-6"
      icon={CalendarClock}
      title="No planning sessions recorded yet"
      description="Start a capacity planning session to see analytics here."
      actions={onNavigateToCapacity && (
        <Button onClick={onNavigateToCapacity}>Open capacity planning</Button>
      )}
    />
  );
}

function AccessGate() {
  return (
    <EmptyStateV2
      className="glass-panel px-6 max-w-md mx-auto"
      icon={Lock}
      title="Admin access required"
      description="Product analytics are only available to organization admins. Contact your admin for access."
    />
  );
}

function formatMinutes(mins: number | null): string {
  if (mins == null) return NA;
  return `${Math.round(mins)}m`;
}

const ONE_DECIMAL = { minimumFractionDigits: 1, maximumFractionDigits: 1 } as const;

function formatDecimal(val: number | null): string {
  if (val == null) return NA;
  return val.toLocaleString(undefined, ONE_DECIMAL);
}

export function PilotAnalyticsV2() {
  const { userRole, currentOrg } = useAuth();
  const isAdmin = userRole === 'super_admin' || userRole === 'admin';
  // Read the org from auth state, not localStorage: the stored id is written
  // asynchronously by the org switcher, so a localStorage read pinned to mount
  // showed the previous org's numbers after switching organizations.
  const orgId = currentOrg?.id ?? null;

  const [metrics, setMetrics] = useState<PilotMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  // One Retry for the page: it bumps the token every panel loads from.
  const [reloadToken, setReloadToken] = useState(0);
  const [usageFailed, setUsageFailed] = useState(false);
  const [planningOpen, setPlanningOpen] = useState(false);

  useEffect(() => {
    // Drop the previous org's numbers immediately so nothing from org A is on
    // screen while org B loads.
    setMetrics(null);
    setError(false);

    if (!isAdmin || !orgId) {
      setLoading(false);
      return;
    }

    setLoading(true);
    let cancelled = false;

    (async () => {
      const result = await fetchPilotMetrics(orgId);
      if (cancelled) return;
      if (result) {
        setMetrics(result);
      } else {
        setError(true);
      }
      setLoading(false);
    })();

    return () => { cancelled = true; };
  }, [isAdmin, orgId, reloadToken]);

  if (!isAdmin) return <AccessGate />;

  // Usage and member activity are the page: a failure in them is said once, at
  // the top, with one way back. Planning adoption is a folded section with its
  // own error inside it.
  const planningFailed = !loading && (error || !metrics);
  const usage = (
    <>
      {usageFailed && (
        <Notice tone="danger" action={<Button onClick={() => setReloadToken(n => n + 1)}>Retry</Button>}>
          Usage and member activity could not be loaded. Check your connection and try again.
        </Notice>
      )}
      <UsageSection reloadToken={reloadToken} onFailureChange={setUsageFailed} />
    </>
  );

  // No decisions means the rate has no denominator — show the dash on its own,
  // never "(—%)".
  const acceptanceLine = metrics && metrics.totalDecisions > 0
    ? `${metrics.acceptedDecisions.toLocaleString()} accepted (${((metrics.acceptedDecisions / metrics.totalDecisions) * 100).toFixed(0)}%)`
    : `${NA} accepted rate — no decisions recorded`;

  let planning: React.ReactNode;
  if (loading) {
    planning = <LoadingSkeleton />;
  } else if (planningFailed || !metrics) {
    planning = (
      <Notice tone="danger" action={<Button onClick={() => setReloadToken(n => n + 1)}>Retry</Button>}>
        Planning metrics could not be loaded. Check your connection and try again.
      </Notice>
    );
  } else if (metrics.totalPlanningSessions === 0 && metrics.totalDecisions === 0) {
    planning = <EmptyState />;
  } else {
    planning = (
      <div className="space-y-6">
        {/* KPI row: product usage, so no candidate rows sit behind these. */}
        <MobileKpiGrid desktopCols="md:grid-cols-2 lg:grid-cols-4">
          <KPICardV2
            label="Planning sessions"
            helpText={SETTINGS_TILE_HELP.pilotUsage}
            value={metrics.totalPlanningSessions.toLocaleString()}
            accent="info"
            noEvidence={PLANNING_EVIDENCE}
          />
          <KPICardV2
            label="Avg session duration"
            helpText={SETTINGS_TILE_HELP.pilotUsage}
            value={formatMinutes(metrics.avgSessionMinutes)}
            accent="info"
            noEvidence={PLANNING_EVIDENCE}
          />
          <KPICardV2
            label="Active planners"
            helpText={SETTINGS_TILE_HELP.pilotUsage}
            value={metrics.uniquePlanningUsers.toLocaleString()}
            accent="info"
            noEvidence={PLANNING_EVIDENCE}
          />
          <KPICardV2
            label="Follow-through updates"
            helpText={SETTINGS_TILE_HELP.pilotUsage}
            value={metrics.followThroughUpdates.toLocaleString()}
            accent="info"
            noEvidence={PLANNING_EVIDENCE}
          />
        </MobileKpiGrid>

        {/* Decision metrics. Each figure keeps its label and, under Total
            decisions, how many were accepted; what the sections and
            spread improvement mean is in the page's help. */}
        <SettingsSection title="Decision metrics">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 md:gap-6">
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1">
                Total decisions
              </div>
              <div className=" text-2xl font-semibold tabular-nums text-foreground">{metrics.totalDecisions.toLocaleString()}</div>
              <div className="text-xs text-muted-foreground mt-0.5">
                {acceptanceLine}
              </div>
            </div>
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1">
                Avg decisions per session
              </div>
              <div className=" text-2xl font-semibold tabular-nums text-foreground">
                {formatDecimal(metrics.avgDecisionsPerSession)}
              </div>
            </div>
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1">
                Avg spread improvement
              </div>
              <div className={`tabular-nums text-2xl font-semibold ${
                metrics.avgSpreadImprovementPct != null && metrics.avgSpreadImprovementPct > 0
                  ? 'text-success'
                  : metrics.avgSpreadImprovementPct != null && metrics.avgSpreadImprovementPct < 0
                    ? 'text-destructive'
                    : 'text-foreground'
              }`}>
                {formatPct(metrics.avgSpreadImprovementPct, { signed: true })}
              </div>
            </div>
          </div>
        </SettingsSection>

        {/* Adoption */}
        <SettingsSection title="Adoption">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 md:gap-6">
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1">
                Unique planning sessions
              </div>
              <div className=" text-2xl font-semibold tabular-nums text-foreground">{metrics.uniquePlanningSessions.toLocaleString()}</div>
            </div>
            <div>
              <div className="text-xs font-medium text-muted-foreground mb-1">
                Unique users
              </div>
              <div className=" text-2xl font-semibold tabular-nums text-foreground">{metrics.uniquePlanningUsers.toLocaleString()}</div>
            </div>
          </div>
        </SettingsSection>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {usage}

      {/* Planning adoption is a feature's usage, not the page's subject:
          folded away under the people who use PlatoVue. It opens by itself
          when it failed, so the error and its Retry are not hidden. */}
      <section className="glass-panel px-4 md:px-6">
        <Disclosure
          keepMounted
          variant="inline"
          summaryClassName="min-h-14"
          open={planningOpen || planningFailed}
          onOpenChange={setPlanningOpen}
          summary={<span className="text-sm font-medium text-foreground">Capacity planning adoption</span>}
        >
          <div className="border-t border-border/60 pb-5 pt-4">{planning}</div>
        </Disclosure>
      </section>
    </div>
  );
}

export default PilotAnalyticsV2;
