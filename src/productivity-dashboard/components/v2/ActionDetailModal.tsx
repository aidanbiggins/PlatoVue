// Action Detail Modal — extracted from CommandCenterV2.tsx
// Props-only presentational component (no useDashboard calls).
// Service calls (saveActionState) are handled via parent onMarkDone callback.

import React from 'react';
import { useInRouterContext, useLocation, useNavigate } from 'react-router-dom';
import { Clock, CheckCircle2, ExternalLink, ChevronLeft, ChevronRight } from 'lucide-react';
import { GlassModal, BUTTON } from '../common';
import { useRetainedOverlayValue } from '../common/overlay/useRetainedOverlayValue';
import { TinyLabel } from './HeadingsV2';
import type { ActionItem } from '../../types/actionTypes';
import { CandidateLabel, CandidateNamesScope } from './common/CandidateLabel';
import { InAppLink } from './common/InAppLink';
import { rolePath } from '../../routes/entityPaths';
import { getAllNavItems } from '../navigation/navStructure';
import { OverlayEntityLink } from './OverlayEntityLink';
import { actionOwnerLink } from './AllActionsModal';
import { useMask } from '../../contexts/DataMaskingContext';

interface ActionDetailModalProps {
  /** Deep link to the candidate in Greenhouse, when the row carries the ids. */
  greenhouseUrl?: string | null;
  /** The candidate's Greenhouse person id, so the name itself links to the record. */
  atsCandidateId?: string | null;
  /** Closes whatever is open over the page before the role page opens (defaults to onClose). */
  onLeave?: () => void;
  action: ActionItem | null;
  onClose: () => void;
  onMarkDone: () => void;
  /** Where this action sits in the queue, for Back / Next. */
  position?: { index: number; total: number };
  onPrev?: () => void;
  onNext?: () => void;
  /** Opens every person an action is about (an action with candidate_ids). */
  onOpenPeople?: (action: ActionItem) => void;
}

/** The requisition, linked to its role page: the modal closes first, then the page opens. */
function RoleLink({ reqId, title, onLeave }: { reqId: string; title: string; onLeave: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <InAppLink
      className="font-medium"
      onClick={() => {
        const fromLabel = getAllNavItems().find(item => item.route === location.pathname)?.label;
        onLeave();
        navigate(rolePath(reqId), { state: { from: `${location.pathname}${location.search}`, ...(fromLabel ? { fromLabel } : {}) } });
      }}
    >
      {title}
    </InAppLink>
  );
}

export function ActionDetailModal({ greenhouseUrl = null, atsCandidateId = null, onLeave, action: selectedAction, onClose, onMarkDone, position, onPrev, onNext, onOpenPeople }: ActionDetailModalProps) {
  const inRouter = useInRouterContext();
  const { mask } = useMask();
  const hasPrev = !!position && position.index > 0;
  const hasNext = !!position && position.index < position.total - 1;
  const action = useRetainedOverlayValue(selectedAction);
  if (!action) return null;
  const owner = action.owner_name ? actionOwnerLink(action) : null;
  // The owner as every action list shows them: under Mask data, masked.
  const ownerName = action.owner_name ? mask(action.owner_name, 'name') : null;

  return (
    <GlassModal
      open={selectedAction !== null}
      title={action.title}
      size="sm"
      onClose={onClose}
      description={
        action.evidence?.short_reason ? (
          <span className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 shrink-0" />
            {action.evidence.short_reason}
          </span>
        ) : undefined
      }
      footer={
        <>
          {/* Back / Next take their own row above Close and Mark done. */}
          {position && (
            <div className="flex w-full items-center justify-between gap-1">
              <button type="button" onClick={onPrev} disabled={!hasPrev} className={`${BUTTON.ghost} whitespace-nowrap`} aria-label="Previous action">
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                Back
              </button>
              <span className="text-xs text-muted-foreground tabular-nums px-1 whitespace-nowrap">{position.index + 1} of {position.total}</span>
              <button type="button" onClick={onNext} disabled={!hasNext} className={`${BUTTON.ghost} whitespace-nowrap`} aria-label="Next action">
                Next
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
          <button type="button" onClick={onClose} className={`${BUTTON.ghost} whitespace-nowrap`}>
            Close
          </button>
          <button type="button" onClick={onMarkDone} className={`${BUTTON.primary} whitespace-nowrap`}>
            <CheckCircle2 className="h-4 w-4" />
            Mark done
          </button>
        </>
      }
    >
      {/* Context details */}
      <CandidateNamesScope candidateIds={action.application_id ? [action.application_id] : []}>
      <div className="space-y-2.5 text-sm">
        {action.application_id && (
          <div className="flex">
            <span className="w-24 text-muted-foreground shrink-0">Candidate</span>
            <span className="text-sm text-foreground font-medium flex flex-wrap items-center gap-x-3 gap-y-1">
              {/* The name opens the candidate's page, closing this first; Greenhouse sits beside it. */}
              <CandidateLabel candidateId={action.application_id} atsCandidateId={atsCandidateId} from="Command Center" onOpenPage={onLeave ?? onClose} />
              {greenhouseUrl && (
                <a
                  href={greenhouseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded"
                >
                  Open in Greenhouse
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              )}
            </span>
          </div>
        )}
        {action.req_title && (
          <div className="flex">
            <span className="w-24 text-muted-foreground shrink-0">Requisition</span>
            {inRouter && action.req_id
              ? <span className="text-sm min-w-0"><RoleLink reqId={action.req_id} title={action.req_title} onLeave={onLeave ?? onClose} /></span>
              : <span className="text-sm text-foreground font-medium">{action.req_title}</span>}
          </div>
        )}
        <div className="flex">
          <span className="w-24 text-muted-foreground shrink-0">Owner</span>
          {/* A named recruiter or hiring manager opens their page; the modal closes first. */}
          <span className="text-foreground">{owner
            ? <OverlayEntityLink kind={owner.kind} id={owner.id} from="Command Center" onLeave={onLeave ?? onClose}>{ownerName}</OverlayEntityLink>
            : ownerName || 'Unassigned'}</span>
        </div>
        {onOpenPeople && (action.candidate_ids?.length ?? 0) > 1 && (
          <div className="flex">
            <span className="w-24 text-muted-foreground shrink-0">People</span>
            <InAppLink className="font-medium" onClick={() => onOpenPeople(action)}>See the {action.candidate_ids!.length} people</InAppLink>
          </div>
        )}
      </div>
      </CandidateNamesScope>

      {/* What to do */}
      {action.recommended_steps && action.recommended_steps.length > 0 && (
        <div className="pt-3 border-t border-border">
          <TinyLabel className="mb-2">Next step</TinyLabel>
          <div className="space-y-2">
            {action.recommended_steps.map((step, idx) => (
              <div key={idx} className="flex items-start gap-2.5 text-sm">
                <span className="shrink-0 w-5 h-5 rounded-full bg-accent/20 text-accent text-xs font-medium flex items-center justify-center mt-0.5">
                  {idx + 1}
                </span>
                <p className="text-foreground">{step}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </GlassModal>
  );
}
