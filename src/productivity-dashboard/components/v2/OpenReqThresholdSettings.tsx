import React, { useEffect, useRef, useState } from 'react';
import { openReqThresholds, validOpenReqThresholds } from '../../services/openReqThresholds';
import type { OpenReqThresholds } from '../../services/openReqThresholds';
import { Input } from '../common/controls';
import { SettingsRow, SettingsSaveBar, SettingsSection } from './SettingsSection';

export function OpenReqThresholdSettings({ configured, onSave }: { configured?: OpenReqThresholds; onSave: (settings: OpenReqThresholds) => Promise<{ saved: boolean; error?: string }> }) {
  const initial = openReqThresholds(configured);
  const [movement, setMovement] = useState(String(initial.movementBusinessDays));
  const [ratio, setRatio] = useState(String(initial.stageAgeRatio));
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const mounted = useRef(true);
  const saving = useRef(false);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  useEffect(() => {
    if (dirtyRef.current) return;
    const settings = openReqThresholds(configured);
    setMovement(String(settings.movementBusinessDays)); setRatio(String(settings.stageAgeRatio));
  }, [configured]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const edit = (set: (value: string) => void) => (event: React.ChangeEvent<HTMLInputElement>) => {
    set(event.target.value); setDirty(true); setMessage(''); setError('');
  };
  const discard = () => {
    const settings = openReqThresholds(configured);
    setMovement(String(settings.movementBusinessDays)); setRatio(String(settings.stageAgeRatio));
    setDirty(false); setError('');
  };
  const save = async () => {
    if (saving.current) return;
    const settings = { movementBusinessDays: Number(movement), stageAgeRatio: Number(ratio) };
    setMessage(''); setError('');
    if (!validOpenReqThresholds(settings)) { setError('Use 1–365 whole business days and a stage-age multiplier greater than 1, up to 10.'); return; }
    saving.current = true; setPending(true);
    try {
      const result = await onSave(settings);
      if (mounted.current) {
        if (result.saved) { setDirty(false); setMessage('Investigation thresholds saved for this workspace.'); }
        else setError(result.error || 'The change was not saved. Try again.');
      }
    } catch { if (mounted.current) setError('The change was not confirmed. Reload settings before retrying.'); }
    finally { saving.current = false; if (mounted.current) setPending(false); }
  };
  return (
    // How these differ from response targets, who they apply to and what
    // each needs before it can flag a req are in the page's help. The one
    // hint left says what a business day is here.
    <SettingsSection title="Open req investigation thresholds">
      <div className="divide-y divide-border/60">
        <SettingsRow label="No recorded movement" hint="UTC weekdays, without holidays." htmlFor="open-req-movement">
          <div className="flex items-center gap-3">
            <Input id="open-req-movement" type="number" min={1} max={365} step={1} value={movement} disabled={pending} onChange={edit(setMovement)} className="w-32 tabular-nums" />
            <span className="text-sm text-muted-foreground">business days</span>
          </div>
        </SettingsRow>
        <SettingsRow label="Stage age" htmlFor="open-req-aging">
          <div className="flex items-center gap-3">
            <Input id="open-req-aging" type="number" min={1.01} max={10} step="any" value={ratio} disabled={pending} onChange={edit(setRatio)} className="w-32 tabular-nums" />
            <span className="text-sm text-muted-foreground">× historical median</span>
          </div>
        </SettingsRow>
      </div>
      <SettingsSaveBar
        className="mt-5"
        dirty={dirty}
        onSave={() => { void save(); }}
        onDiscard={discard}
        saving={pending}
        error={error || null}
        savedMessage={message || null}
        subject="investigation thresholds"
      />
    </SettingsSection>
  );
}
