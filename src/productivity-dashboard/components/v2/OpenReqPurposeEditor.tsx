import React, { useEffect, useState } from 'react';
import { useDashboard } from '../../hooks/useDashboardContext';
import { isReviewQueue } from '../../services/requisitionPurpose';
import { Button, Disclosure, Notice, Select } from '../common/controls';
import { useIsMobile } from '../../hooks/useIsMobile';

export function OpenReqPurposeEditor({ reqId, onSaved }: { reqId: string; onSaved: (reviewQueue: boolean) => void }) {
  // A phone keeps the review queues list in the page's More menu.
  const phone = useIsMobile();
  const { state, updateConfig } = useDashboard();
  const config = state.dataStore.config;
  const savedPurpose = isReviewQueue(reqId, config) ? 'review_queue' : 'hiring';
  const [purpose, setPurpose] = useState(savedPurpose);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setPurpose(savedPurpose); setError(''); }, [savedPurpose, reqId]);
  const save = async () => {
    setSaving(true); setError('');
    try {
      const result = await updateConfig({ ...config, requisitionPurposes: { ...config.requisitionPurposes, [reqId]: purpose as 'hiring' | 'review_queue' }, lastUpdated: new Date() });
      if (!result.saved) { setError(result.error || 'Could not save this classification. Please retry.'); return; }
      onSaved(purpose === 'review_queue');
    } catch { setError('Save was not confirmed. Your existing classification is unchanged; please retry.'); }
    finally { setSaving(false); }
  };
  return <Disclosure summary={`Requisition purpose · ${savedPurpose === 'review_queue' ? 'Talent pool / review queue' : 'Hiring role'}`}>
    <div className="space-y-3">
      <label id="req-purpose-label" className="block text-xs text-muted-foreground">Purpose</label>
      <Select id="req-purpose" labelledBy="req-purpose-label" value={purpose} disabled={saving} onChange={value => { setPurpose(value); setError(''); }} options={[{ value: 'hiring', label: 'Hiring role' }, { value: 'review_queue', label: 'Talent pool / review queue' }]} />
      <p className="text-xs text-muted-foreground">{`Review queues never count in hiring columns, forecasts or benchmarks; Include review queues in the master filters still shows them. Shared with your workspace; undo it from ${phone ? 'More › Review queues on Open req status' : 'Review queues beside the Open req status title'}.`}</p>{/* caption-ok: state, what saving this setting does, inside the folded editor */}
      <Button variant="primary" disabled={saving || purpose === savedPurpose} onClick={() => void save()}>{saving ? 'Saving…' : 'Save requisition purpose'}</Button>
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
    </div>
  </Disclosure>;
}
