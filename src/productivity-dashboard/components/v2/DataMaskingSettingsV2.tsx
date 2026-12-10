'use client';

import React from 'react';
import { Users, Mail, Hash } from 'lucide-react';
import { useDataMasking } from '../../contexts/DataMaskingContext';
import { Toggle } from '../common/controls';
import { PanelTitle } from './HeadingsV2';
import { SettingsSection } from './SettingsSection';

// Examples must match what generatePseudonym() in DataMaskingContext actually
// emits (5-digit names, 6-digit ids), or the page describes a format the user
// never sees.
const MASKED_ITEMS = [
  { icon: Users, label: 'Recruiter and hiring manager names, and candidate names when your account can view them', example: 'Person_04217' },
  { icon: Mail, label: 'Email addresses', example: 'user418362@masked.example' },
  { icon: Hash, label: 'Identifiers', example: 'ID_004217' },
];

export function DataMaskingSettingsV2() {
  const { isMasked, toggleMasking } = useDataMasking();

  return (
    <div className="space-y-6">
      {/* The switch: a fixed label, a line saying what it does right now.
          The state is the switch's; the copy never shouts it in colour. The
          label is the card's title, on the same step as the cards below it,
          and the switch stays at the right edge on a phone too. */}
      <section className="glass-panel p-4 md:p-6" aria-labelledby="masking-switch-label">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <PanelTitle id="masking-switch-label">Mask personal data</PanelTitle>
            <p className="text-sm text-muted-foreground">
              {isMasked ? 'Names are replaced with pseudonyms on this device.' : 'Names you are allowed to see are shown as recorded.'}
            </p>
          </div>
          <Toggle checked={isMasked} onChange={toggleMasking} size="md" aria-label="Mask personal data" />
        </div>
        {/* The switch changes what this screen paints, not who may see a
            name: that is the admin's grant (candidate names design, D11).
            A scope, so it stays; "on this device" is already the line above. */}
        <p className="mt-5 border-t border-border/60 pt-5 text-sm text-muted-foreground">
          Who can see candidate names is set by an organization admin.
          This setting is stored locally in your browser and does not affect other users.
        </p>
      </section>

      {/* What the switch changes, with the format each becomes. That masking
          is consistent, and when to use it, are in the page's help. */}
      <SettingsSection title="What gets masked">
        <ul className="divide-y divide-border/60">
          {MASKED_ITEMS.map(({ icon: Icon, label, example }) => (
            <li key={label} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="text-sm text-foreground">{label}</div>
                <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">{example}</div>
              </div>
            </li>
          ))}
        </ul>
      </SettingsSection>
    </div>
  );
}

export default DataMaskingSettingsV2;
