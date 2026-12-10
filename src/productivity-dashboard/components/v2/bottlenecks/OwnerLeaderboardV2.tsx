'use client';

// OwnerLeaderboardV2.tsx
// Displays owner-level breach aggregation (HM leaderboard) (V2 version)

import React, { useState } from 'react';
import { HelpCircle } from 'lucide-react';
import { DwellRecordRef, OwnerBreachSummary, SlaOwnerType, SLA_THRESHOLDS } from '../../../types/slaTypes';
import { HelpDrawer } from '../../common';
import { IconButton } from '../../common/controls';
import { SLA_BREACH_SUMMARY_HELP } from './bottlenecksHelpContent';
import { LabelTitle, TinyLabel } from '../HeadingsV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import { NA, formatHours } from '../format';
import { useMask } from '../../../contexts/DataMaskingContext';
import { EntityLink } from '../common/EntityLink';
import { DWELL_NOTE, INLINE_EVIDENCE_BUTTON, stageName, useDwellEvidence } from './dwellEvidence';

interface OwnerLeaderboardV2Props {
  owners: OwnerBreachSummary[];
  breachByOwnerType: Record<SlaOwnerType, number>;
  /** The breached stays behind `breachByOwnerType`, so each count can open its rows. */
  breachRecordsByOwnerType?: Record<SlaOwnerType, DwellRecordRef[]>;
  onOwnerClick?: (ownerId: string, ownerType: SlaOwnerType) => void;
}

/** The page an owner's name opens, by who they are; Ops and an unknown owner are not one person's page. */
const OWNER_PAGE: Partial<Record<SlaOwnerType, 'hm' | 'recruiter'>> = { HM: 'hm', RECRUITER: 'recruiter' };

/** A name over the row's own button: it takes clicks only where it is a link, so a name that is not one still opens the row. */
const ABOVE_ROW = 'pointer-events-none relative [&_button]:pointer-events-auto';

/**
 * One hue per owner type. RECRUITER and OPS both resolved to `info`, so the
 * two roles were the same colour everywhere on this tab.
 */
function getOwnerTypeColor(ownerType: SlaOwnerType): string {
  switch (ownerType) {
    case 'HM':
      return 'text-accent';
    case 'RECRUITER':
      return 'text-info';
    case 'OPS':
      return 'text-muted-foreground';
    default:
      return 'text-muted-foreground';
  }
}

function getOwnerTypeBorderColor(ownerType: SlaOwnerType): string {
  switch (ownerType) {
    case 'HM':
      return 'hsl(var(--accent))';
    case 'RECRUITER':
      return 'hsl(var(--info))';
    case 'OPS':
      return 'hsl(var(--muted-foreground))';
    default:
      return 'hsl(var(--border))';
  }
}

function getOwnerTypeLabel(ownerType: SlaOwnerType): string {
  switch (ownerType) {
    case 'HM':
      return 'Hiring Manager';
    case 'RECRUITER':
      return 'Recruiter';
    case 'OPS':
      return 'TA Ops';
    default:
      // SlaOwnerType is a closed union; this arm is unreachable in practice.
      return NA;
  }
}

export function OwnerLeaderboardV2({
  owners,
  breachByOwnerType,
  breachRecordsByOwnerType,
  onOwnerClick,
}: OwnerLeaderboardV2Props) {
  const { mask } = useMask();
  const [showHelp, setShowHelp] = useState(false);
  const { openEvidence, sectionForRecords } = useDwellEvidence();
  const totalBreaches =
    breachByOwnerType.HM + breachByOwnerType.RECRUITER + breachByOwnerType.OPS;

  const OWNER_TYPES: SlaOwnerType[] = ['HM', 'RECRUITER', 'OPS'];

  /** The breaches owned by one owner type, or by every type at once. */
  const openBreaches = (type: SlaOwnerType | 'all') => {
    if (!breachRecordsByOwnerType) return;
    const types = type === 'all' ? OWNER_TYPES : [type];
    openEvidence({
      title: type === 'all' ? 'Total breaches' : `${getOwnerTypeLabel(type)} breaches`,
      subtitle: 'SLA breach summary',
      description:
        type === 'all'
          ? 'Every stage stay that passed its SLA inside the selected window, by the owner type responsible for the stage.'
          : `Stage stays that passed their SLA inside the selected window in stages a ${getOwnerTypeLabel(type).toLowerCase()} is responsible for.`,
      sections: types.map((t) => sectionForRecords(t.toLowerCase(), getOwnerTypeLabel(t), breachRecordsByOwnerType[t] ?? [])),
      note: DWELL_NOTE,
    });
  };

  // Filter to only show owners with sufficient breaches
  const qualifiedOwners = owners.filter(
    (o) => o.breach_count >= SLA_THRESHOLDS.MIN_BREACHES_FOR_LEADERBOARD
  );

  return (
    <div className="glass-panel p-4">
      {/* Below md the collapsible section around this panel prints the title,
          so only the help control stays in the header row. */}
      <div className="flex items-center justify-end md:justify-between mb-3 pb-2 border-b border-border/50">
        <LabelTitle className="hidden md:block">SLA breach summary</LabelTitle>
        <IconButton aria-label="Help for SLA breach summary" onClick={() => setShowHelp(true)}>
          <HelpCircle className="w-5 h-5" />
        </IconButton>
      </div>
      <HelpDrawer
        isOpen={showHelp}
        onClose={() => setShowHelp(false)}
        title="SLA Breach Summary"
        content={SLA_BREACH_SUMMARY_HELP}
      />

      {/* Summary by Owner Type */}
      <div className="flex gap-4 mb-4 p-3 bg-muted/30 rounded-md">
        <div className="flex-1">
          <TinyLabel>Total breaches</TinyLabel>
          {breachRecordsByOwnerType ? (
            <button
              type="button"
              onClick={() => openBreaches('all')}
              aria-label={`Open the ${totalBreaches} SLA breaches`}
              className={`${INLINE_EVIDENCE_BUTTON} tabular-nums text-2xl font-bold text-foreground`}
            >
              {totalBreaches.toLocaleString()}
            </button>
          ) : (
            <div className="tabular-nums text-2xl font-bold text-foreground">
              {totalBreaches.toLocaleString()}
            </div>
          )}
        </div>

        <div className="flex gap-3 items-center">
          {OWNER_TYPES.map((type) => {
            const count = breachByOwnerType[type] ?? 0;
            const percent = totalBreaches > 0 ? (count / totalBreaches) * 100 : 0;
            const figure = (
              <>
                {count.toLocaleString()}
                <span className="text-xs text-muted-foreground ml-1">
                  ({percent.toFixed(0)}%)
                </span>
              </>
            );

            return (
              <div key={type} className="text-center">
                <div className={`text-xs font-medium ${getOwnerTypeColor(type)}`}>
                  {getOwnerTypeLabel(type)}
                </div>
                {breachRecordsByOwnerType ? (
                  <button
                    type="button"
                    onClick={() => openBreaches(type)}
                    aria-label={`Open the ${count} breaches owned by ${getOwnerTypeLabel(type)}`}
                    className={`${INLINE_EVIDENCE_BUTTON} tabular-nums font-semibold text-foreground`}
                  >
                    {figure}
                  </button>
                ) : (
                  <div className="tabular-nums font-semibold text-foreground">{figure}</div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Owner Leaderboard */}
      {qualifiedOwners.length > 0 ? (
        <>
          <TinyLabel className="mb-2">
            Owner leaderboard (HMs with {SLA_THRESHOLDS.MIN_BREACHES_FOR_LEADERBOARD}+ breaches)
          </TinyLabel>
          <div className="flex flex-col gap-2">
            {qualifiedOwners.slice(0, 5).map((owner) => {
              const ownerName = owner.owner_name ? mask(owner.owner_name, 'name') : NA;
              const kind = OWNER_PAGE[owner.owner_type];
              const row = (
                <>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-foreground truncate" title={owner.owner_name ? ownerName : 'Owner name not provided'}>
                      {owner.owner_name && kind ? (
                        <span className={ABOVE_ROW}>
                          <EntityLink kind={kind} id={owner.owner_id} from="Bottlenecks"><span className="min-w-0 truncate">{ownerName}</span></EntityLink>
                        </span>
                      ) : ownerName}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      <span className="opacity-70">Breaches in:</span>{' '}
                      {owner.breach_stages.map(stageName).join(', ')}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="tabular-nums font-semibold text-destructive">
                      {owner.breach_count.toLocaleString()} breaches
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Avg: {formatHours(owner.avg_breach_hours)} over
                    </div>
                  </div>
                </>
              );
              const surface = 'flex items-center justify-between gap-3 w-full text-left min-h-[44px] px-3 py-2 bg-muted/30 rounded-lg border border-border/50';
              const style = {
                borderLeftWidth: '4px',
                borderLeftColor: getOwnerTypeBorderColor(owner.owner_type),
              };

              // The row opens the owner's breaches and the name opens their
              // page: the row's button covers the row, the name sits above it.
              return onOwnerClick ? (
                <div
                  key={`${owner.owner_type}:${owner.owner_id}`}
                  className={`relative ${surface} hover:bg-muted/50 transition-colors cursor-pointer`}
                  style={style}
                >
                  <button
                    type="button"
                    onClick={() => onOwnerClick(owner.owner_id, owner.owner_type)}
                    aria-label={`Open breach detail for ${ownerName}`}
                    className="absolute inset-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  />
                  {row}
                </div>
              ) : (
                <div key={`${owner.owner_type}:${owner.owner_id}`} className={surface} style={style}>
                  {row}
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <EmptyStateV2
          size="sm"
          title="No owner reaches the leaderboard"
          description={`Nobody has ${SLA_THRESHOLDS.MIN_BREACHES_FOR_LEADERBOARD}+ breaches, so the counts above are aggregated by owner type instead.`}
        />
      )}
      {/* Who reaches the leaderboard is said above it and in the section's "?". */}
    </div>
  );
}

export default OwnerLeaderboardV2;
