/**
 * WeeklyEmailSetting — the Monday email on or off, for the signed-in member
 * in the current organization (weekly_digest_prefs, migration 136). On when
 * no choice is saved. The switch moves at once and comes back if the server
 * refuses. Platform super admins also get "Send me this week's", a preview
 * to their own address.
 *
 * What the email holds, and that every email carries its own off link, is in
 * the page's help. Before migration 136 the table is missing and the switch
 * stays out of sight.
 */
import React, { useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import { Button } from '../common/controls';
import { SettingsSection, SettingsSwitchRow } from './SettingsSection';
import { EmptyStateV2 } from './EmptyStateV2';
import { useAuth } from '../../../contexts/AuthContext';
import { getWeeklyDigestPref, sendWeeklyDigestTest, setWeeklyDigestEnabled } from '../../services/weeklyDigestPrefs';

type Message = { kind: 'ok' | 'error'; text: string } | null;

export function WeeklyEmailSetting() {
  const { currentOrg, supabaseUser, userRole } = useAuth();
  const isSuperAdmin = userRole === 'super_admin';
  const orgId = currentOrg?.id ?? null;
  const userId = supabaseUser?.id ?? null;
  // undefined while loading, null when the table is not there yet.
  const [enabled, setEnabled] = useState<boolean | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [sending, setSending] = useState(false);
  const [testMessage, setTestMessage] = useState<Message>(null);

  useEffect(() => {
    if (!orgId || !userId) return;
    let active = true;
    setEnabled(undefined);
    setMessage(null);
    getWeeklyDigestPref(orgId, userId).then(
      pref => { if (active) setEnabled(pref.available ? pref.enabled : null); },
      () => { if (active) { setEnabled(true); setMessage({ kind: 'error', text: 'Your email setting could not be read. Showing the default.' }); } },
    );
    return () => { active = false; };
  }, [orgId, userId]);

  if (!orgId || !userId) return null;
  if (enabled === null) {
    return <EmptyStateV2 className="glass-panel px-6" icon={Mail} title="The Monday email is not available yet." />;
  }

  const choose = async (next: boolean) => {
    if (saving || enabled === undefined || next === enabled) return;
    const before = enabled;
    setEnabled(next);
    setSaving(true);
    setMessage(null);
    try {
      await setWeeklyDigestEnabled(orgId, userId, next);
      setMessage({ kind: 'ok', text: next ? 'Saved. You get the email every Monday.' : 'Saved. No Monday email.' });
    } catch {
      setEnabled(before);
      setMessage({ kind: 'error', text: 'Your email setting could not be saved. The previous one is still in effect.' });
    } finally {
      setSaving(false);
    }
  };

  const sendTest = async () => {
    if (sending) return;
    setSending(true);
    setTestMessage(null);
    try {
      const { sample } = await sendWeeklyDigestTest(orgId);
      setTestMessage({ kind: 'ok', text: sample ? 'Sent to your address: a sample, as you have no email this week.' : 'Sent to your address.' });
    } catch (err) {
      setTestMessage({ kind: 'error', text: err instanceof Error ? err.message : 'The test email could not be sent.' });
    } finally {
      setSending(false);
    }
  };

  return (
    <SettingsSection title="Monday email">
      {enabled === undefined ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <SettingsSwitchRow label="Email me every Monday" checked={enabled} disabled={saving} onChange={next => { void choose(next); }}>
          {message && (
            <p role={message.kind === 'error' ? 'alert' : 'status'} className={`mt-2 text-sm ${message.kind === 'error' ? 'text-destructive' : 'text-success'}`}>{message.text}</p>
          )}
        </SettingsSwitchRow>
      )}
      {isSuperAdmin && (
        <div className="border-t border-border/60 pt-5">
          <Button variant="secondary" size="sm" loading={sending} onClick={() => { void sendTest(); }} fullWidthOnMobile>
            Send me this week&rsquo;s
          </Button>
          {testMessage && (
            <p role={testMessage.kind === 'error' ? 'alert' : 'status'} className={`mt-2 text-sm ${testMessage.kind === 'error' ? 'text-destructive' : 'text-success'}`}>{testMessage.text}</p>
          )}
        </div>
      )}
    </SettingsSection>
  );
}
