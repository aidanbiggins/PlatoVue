/**
 * MeetingPackDialog
 *
 * The meeting pack is a document, so it uses the centered document shell
 * (`GlassModal size="lg" align="top"`): a preview of the pack output with
 * status filter pills and Copy / Download .md actions in the footer.
 */

import React, { useState, useMemo, useCallback } from 'react';
import { GlassModal, BUTTON } from '../../common';
import { Button } from '../../common/controls';
import { TinyLabel } from '../HeadingsV2';
import { Clipboard, Check, Download, Sparkles, AlertCircle } from 'lucide-react';
import {
  RebalanceDecision,
  RebalanceDecisionStatus,
} from '../../../types/rebalanceDecisionTypes';
import { formatMeetingPack, MeetingPackOptions } from '../../../services/rebalanceDecisionService';
import type { MeetingPackAINarration } from '../../../services/meetingPackNarrationService';

const ALL_STATUSES: RebalanceDecisionStatus[] = ['ACCEPTED', 'REJECTED', 'DEFERRED', 'PENDING'];

const STATUS_COLORS: Record<RebalanceDecisionStatus, string> = {
  ACCEPTED: 'bg-success-subtle text-success ring-1 ring-success/30',
  REJECTED: 'bg-destructive-subtle text-destructive ring-1 ring-destructive/30',
  DEFERRED: 'bg-warning-subtle text-warning ring-1 ring-warning/30',
  PENDING: 'bg-muted/60 text-muted-foreground ring-1 ring-border',
};

interface MeetingPackDialogProps {
  isOpen: boolean;
  onClose: () => void;
  decisions: RebalanceDecision[];
  weekKey: string;
  privacyMode: 'normal' | 'anonymized';
  context?: MeetingPackOptions['context'];
  onCopy: (text: string) => Promise<boolean>;
  onExport: (text: string, weekKey: string) => void;
  aiEnabled?: boolean;
  onRequestAINarration?: () => Promise<void>;
  aiLoading?: boolean;
  aiFallbackReason?: string;
  aiNarration?: MeetingPackAINarration | null;
}

export function MeetingPackDialog({
  isOpen,
  onClose,
  decisions,
  weekKey,
  privacyMode,
  context,
  onCopy,
  onExport,
  aiEnabled,
  onRequestAINarration,
  aiLoading,
  aiFallbackReason,
  aiNarration,
}: MeetingPackDialogProps) {
  const [selectedStatuses, setSelectedStatuses] = useState<Set<RebalanceDecisionStatus>>(
    () => new Set(ALL_STATUSES)
  );
  const [copied, setCopied] = useState(false);

  const toggleStatus = useCallback((status: RebalanceDecisionStatus) => {
    setSelectedStatuses(prev => {
      const next = new Set(prev);
      if (next.has(status)) {
        // Don't allow deselecting all
        if (next.size <= 1) return prev;
        next.delete(status);
      } else {
        next.add(status);
      }
      return next;
    });
  }, []);

  const packText = useMemo(() => {
    return formatMeetingPack(decisions, weekKey, {
      includeStatuses: ALL_STATUSES.filter(s => selectedStatuses.has(s)),
      privacyMode,
      context,
    });
  }, [decisions, weekKey, selectedStatuses, privacyMode, context]);

  const handleCopy = useCallback(async () => {
    const ok = await onCopy(packText);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }, [packText, onCopy]);

  const handleDownload = useCallback(() => {
    onExport(packText, weekKey);
  }, [packText, weekKey, onExport]);

  return (
    <GlassModal
      open={isOpen}
      title="Meeting pack"
      subtitle={weekKey}
      onClose={onClose}
      size="lg"
      align="top"
      footer={
        <>
          <button type="button" onClick={handleDownload} className={BUTTON.secondary}>
            <Download className="w-4 h-4" />
            Download markdown
          </button>
          <button type="button" onClick={handleCopy} className={BUTTON.primary}>
            {copied ? (
              <>
                <Check className="w-4 h-4" />
                Copied
              </>
            ) : (
              <>
                <Clipboard className="w-4 h-4" />
                Copy
              </>
            )}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Status filter pills */}
        <div className="flex flex-wrap gap-2">
          {ALL_STATUSES.map(status => {
            const active = selectedStatuses.has(status);
            return (
              <button
                key={status}
                type="button"
                onClick={() => toggleStatus(status)}
                aria-pressed={active}
                className={`
                  px-3 py-1.5 rounded-full text-xs font-semibold transition-opacity
                  min-h-[44px] min-w-[44px]
                  focus-visible:ring-2 focus-visible:ring-ring/50 outline-none
                  ${STATUS_COLORS[status]}
                  ${active ? 'opacity-100' : 'opacity-40'}
                `}
              >
                {status}
              </button>
            );
          })}

          {privacyMode === 'anonymized' && (
            <span className="px-3 py-1.5 rounded-full text-xs font-semibold bg-muted/50 text-muted-foreground border border-border self-center">
              Anonymized
            </span>
          )}
        </div>

        {/* AI Enhancement bar (BYOK only) */}
        {aiEnabled && (
          <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-accent/5 border border-accent/20">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-accent" />
              <span className="text-sm text-foreground">AI Narration</span>
            </div>
            {aiNarration?.validated ? (
              <span className="flex items-center gap-1.5 text-xs text-success">
                <Check className="h-3.5 w-3.5" />
                Generated
              </span>
            ) : aiFallbackReason ? (
              <span className="flex items-center gap-1.5 text-xs text-warning">
                <AlertCircle className="h-3.5 w-3.5" />
                {aiFallbackReason}
              </span>
            ) : (
              <Button
                size="sm"
                onClick={onRequestAINarration}
                loading={aiLoading}
                className="bg-accent/20 text-accent hover:bg-accent/30 border-0"
              >
                {aiLoading ? 'Generating…' : 'Enhance with AI'}
              </Button>
            )}
          </div>
        )}

        {/* AI Narration panel (when validated) */}
        {aiNarration?.validated && (
          <div className="rounded-lg border border-accent/20 bg-accent/5 p-4 space-y-3">
            <p className="text-sm text-foreground leading-relaxed">{aiNarration.summary}</p>
            {aiNarration.key_risks.length > 0 && (
              <div>
                <TinyLabel>Risks</TinyLabel>
                <ul className="mt-1 space-y-1">
                  {aiNarration.key_risks.map((risk, i) => (
                    <li key={i} className="text-xs text-foreground flex items-start gap-1.5">
                      <span className="text-warning mt-0.5">&#8226;</span>
                      {risk}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div>
              <TinyLabel>Recommendation</TinyLabel>
              <p className="mt-1 text-xs text-foreground">{aiNarration.recommendation}</p>
            </div>
            <p className="text-micro text-muted-foreground">
              AI-generated by {aiNarration.generated_by} — every number checked against the source data; wording is the model's
            </p>
          </div>
        )}

        {/* Preview pane */}
        <div
          className="overflow-auto rounded-lg bg-muted/50 border border-border p-4 tabular-nums text-xs leading-relaxed text-foreground whitespace-pre-wrap min-h-[300px]"
          role="region"
          aria-label="Meeting pack preview"
        >
          {packText}
        </div>
      </div>
    </GlassModal>
  );
}
