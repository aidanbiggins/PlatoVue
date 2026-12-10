/**
 * CountingRulesSettings — Settings › How we count › Counting rules.
 *
 * The org-wide rules every number follows, on one page an admin can find:
 *
 *   Data window   how far back every device loads (DataWindowSettings)
 *   Weeks         the timezone weeks are cut in for AI answers and server
 *                 reports (TimezoneSettings)
 *   Interviews    whether a scorecard filed with no booking counts as a held
 *                 interview (ScorecardOnlyInterviewsSetting)
 *   Benchmarks    anonymous benchmark sharing with other customers
 *
 * These sections used to sit mid-way down Organization and access, between
 * the workspace name and the members table. The controls themselves are the
 * same components; only the page moved.
 *
 * On a phone the office list (one picker per office) goes last, so the
 * Interviews and Benchmarks switches are not behind it.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Notice } from '../common/controls';
import { SettingsSection, SettingsSwitchRow } from './SettingsSection';
import { DataWindowSettings } from './DataWindowSettings';
import { TimezoneSettings } from './TimezoneSettings';
import { OfficeTimeZoneSettings } from './OfficeTimeZoneSettings';
import { ScorecardOnlyInterviewsSetting } from './ScorecardOnlyInterviewsSetting';
import { getBenchmarksOptIn, setBenchmarksOptIn } from '../../services/benchmarksService';
import { useAuth } from '../../../contexts/AuthContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useFlashStatus } from './common/FlashStatus';

export function CountingRulesSettings() {
  const { currentOrg, user, userRole } = useAuth();
  const orgId = currentOrg?.id ?? null;

  // The org role, not the super-admin flag: the benchmark switch and the
  // timezone are is_org_admin() writes, as on Organization and access.
  const orgRole = useMemo(
    () => user?.memberships.find(m => m.organization_id === orgId)?.role ?? null,
    [user?.memberships, orgId],
  );
  const canManage = orgRole === 'admin';
  const canEditOrg = userRole === 'super_admin' || orgRole === 'admin';

  // Anonymous benchmark sharing (migration 111): off until an admin turns it
  // on. Unknown (null) until read; the switch moves at once and comes back
  // if the server refuses.
  const [benchmarksOptIn, setBenchmarksOptInState] = useState<boolean | null>(null);
  const [benchmarksPending, setBenchmarksPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // A phone says a switch saved in a moment's flash over the tab bar, not a
  // notice at the top of the page, far above the switch.
  const phone = useIsMobile();
  const flash = useFlashStatus();
  useEffect(() => { if (phone && success) flash(success); }, [phone, success, flash]);
  const scopeRef = useRef({ orgId, active: true });
  if (scopeRef.current.orgId !== orgId) scopeRef.current = { orgId, active: true };
  useEffect(() => {
    const scope = scopeRef.current;
    return () => { scope.active = false; };
  }, [orgId]);

  useEffect(() => {
    if (!orgId || !canManage) return;
    const scope = scopeRef.current;
    setBenchmarksOptInState(null);
    getBenchmarksOptIn(orgId).then(
      value => { if (scopeRef.current === scope && scope.active) setBenchmarksOptInState(value); },
      () => { /* unknown stays disabled rather than showing a guess */ },
    );
  }, [orgId, canManage]);

  const handleBenchmarksOptIn = useCallback(async (enabled: boolean) => {
    const scope = scopeRef.current;
    const isCurrent = () => scopeRef.current === scope && scope.active;
    if (!orgId || !canManage || benchmarksPending) return;
    const previous = benchmarksOptIn;
    setError(null);
    setSuccess(null);
    setBenchmarksPending(true);
    setBenchmarksOptInState(enabled);
    try {
      await setBenchmarksOptIn(orgId, enabled);
      if (!isCurrent()) return;
      setSuccess(enabled ? 'Benchmark sharing is on' : 'Benchmark sharing is off');
    } catch (err: any) {
      if (!isCurrent()) return;
      setBenchmarksOptInState(previous);
      setError(err?.message || 'Failed to change benchmark sharing');
    } finally {
      if (isCurrent()) setBenchmarksPending(false);
    }
  }, [orgId, canManage, benchmarksPending, benchmarksOptIn]);

  if (!orgId) {
    return <p className="text-sm text-muted-foreground">Select an organization to see its counting rules.</p>;
  }

  // Offices: the clock the Interview Calendar's Office time reads for each one.
  // How each office's zone starts (from its name) is in the page's help.
  const officeSection = canManage && (
    <SettingsSection title="Office time zones" description="The clock the Interview Calendar uses for each office in Office time.">
      <OfficeTimeZoneSettings key={orgId} orgId={orgId} canEdit={canManage} />
    </SettingsSection>
  );

  // Each section is its title and its control; what a section governs, and
  // why, is in the page's help (settings.ts, settings-counting-rules).
  return (
    <div className="space-y-6" data-testid="counting-rules">
      {error && <Notice tone="danger">{error}</Notice>}
      {success && !phone && <Notice tone="success">{success}</Notice>}

      {/* Data window: how far back every device loads, decided with the org's own numbers. */}
      <SettingsSection title="Data window">
        <DataWindowSettings key={orgId} orgId={orgId} canEdit={canEditOrg} />
      </SettingsSection>

      {/* Weeks: the timezone server reports and AI answers cut weeks in. */}
      {canManage && (
        <SettingsSection title="Weeks and reports">
          <TimezoneSettings orgId={orgId} canEdit={canManage} />
        </SettingsSection>
      )}

      {!phone && officeSection}

      {/* Interviews: what counts as a held interview, an admin's choice. */}
      <SettingsSection title="Interviews">
        <ScorecardOnlyInterviewsSetting canEdit={canEditOrg} />
      </SettingsSection>

      {/* Anonymous benchmarks: an admin's choice, off by default. */}
      {canManage && (
        <SettingsSection title="Benchmarks">
          <SettingsSwitchRow
            label="Share anonymous benchmarks with other PlatoVue customers"
            hint="Only a median and a count leave your workspace, never names, roles or candidates."
            checked={benchmarksOptIn === true}
            onChange={enabled => { void handleBenchmarksOptIn(enabled); }}
            disabled={benchmarksOptIn === null || benchmarksPending}
          />
        </SettingsSection>
      )}

      {phone && officeSection}
      {/* Out of the flow, last, so it never moves the page. */}
      {phone && flash.node}
    </div>
  );
}

export default CountingRulesSettings;
