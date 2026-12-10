/**
 * GreenhouseLinkHostSetting — which Greenhouse host this org's records live
 * on. Greenhouse shards tenants across app.greenhouse.io, app2, app3, app4…
 * and a deep link to the wrong host fails, so an admin sets it once and
 * every link on every page and in every worker is built with it.
 */
import React, { useEffect, useState } from 'react';
import { Input, VERBATIM_INPUT_PROPS } from '../common/controls';
import { SettingsRow, SettingsSaveBar, SettingsSection } from './SettingsSection';
import { useAuth } from '../../../contexts/AuthContext';
import { useDashboard } from '../../hooks/useDashboardContext';
import { DEFAULT_GREENHOUSE_HOST, normalizeGreenhouseHost } from '../../services/atsLinks';

export function GreenhouseLinkHostSetting() {
  const { userRole } = useAuth();
  const canEdit = userRole === 'admin' || userRole === 'super_admin';
  const { state, updateConfig } = useDashboard();
  const current = state.dataStore.config.greenhouseAppHost ?? null;
  const [value, setValue] = useState(current ?? '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The host just saved, until the config in context catches up with it.
  const [applied, setApplied] = useState<{ host: string | null } | null>(null);
  const baseline = applied ? applied.host : current;

  useEffect(() => { setValue(current ?? ''); setApplied(null); }, [current]);

  const normalized = value.trim() === '' ? null : normalizeGreenhouseHost(value);
  const invalid = value.trim() !== '' && normalized === null;
  const unchanged = (normalized ?? null) === (baseline ?? null);
  const example = `https://${normalized ?? DEFAULT_GREENHOUSE_HOST}/people/123?application_id=456`;

  const save = async () => {
    if (!canEdit || invalid || unchanged) return;
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const result = await updateConfig({ ...state.dataStore.config, greenhouseAppHost: normalized });
      if (result.saved) { setApplied({ host: normalized }); setSaved(true); } else setError(result.error ?? 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  // What is in force, said under the field. Saved and failed are the save bar's to say.
  const status = !canEdit
    ? 'Only an organization admin can change this.'
    : baseline ? `Current: ${baseline}` : `Current: ${DEFAULT_GREENHOUSE_HOST} (default)`;

  return (
    <SettingsSection
      data-testid="greenhouse-link-host"
      title="Greenhouse links"
    >
      {/* Why the host matters (one host per customer) is in the page's help. */}
      <div className="divide-y divide-border/60">
      <SettingsRow
        label="Greenhouse host"
        htmlFor="greenhouse-host"
        hint="Paste any Greenhouse URL; every link in PlatoVue uses its host."
      >
        <Input
          id="greenhouse-host"
          value={value}
          onChange={e => { setValue(e.target.value); setSaved(false); setError(null); }}
          placeholder={DEFAULT_GREENHOUSE_HOST}
          {...VERBATIM_INPUT_PROPS}
          inputMode="url"
          invalid={invalid}
          disabled={!canEdit || saving}
          className="w-full"
        />
        <p className="mt-1.5 text-xs text-muted-foreground break-all">
          {invalid ? 'That is not a Greenhouse host. Expected something like app2.greenhouse.io.' : `Links will look like ${example}`}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{status}</p>
      </SettingsRow>
      </div>
      <SettingsSaveBar
        className="mt-5"
        dirty={canEdit && (invalid || !unchanged)}
        onSave={() => { void save(); }}
        onDiscard={() => { setValue(baseline ?? ''); setError(null); }}
        saving={saving}
        blockedReason={invalid ? 'Enter a Greenhouse host such as app2.greenhouse.io.' : null}
        error={error}
        savedMessage={saved ? 'Saved. Links use it right away.' : null}
        subject="the Greenhouse host"
        saveLabel="Save host"
      />
    </SettingsSection>
  );
}
