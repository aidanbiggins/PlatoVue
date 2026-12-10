/**
 * EvidenceProvider — one evidence drawer for the whole app.
 *
 * Any screen calls `useEvidence().openEvidence({ title, sections, ... })`
 * and the shared drawer opens over the rows. Screens never mount a drawer of
 * their own, so every drill-down looks and behaves the same: same columns,
 * same masking, same ATS links, same sorting and paging, same empty state.
 */
import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { EvidenceDrawer, EvidencePageNameContext } from './EvidenceDrawer';
import type { EvidenceAction, EvidenceRequest } from '../../../types/evidence';
import { useRetainedOverlayValue } from '../../common/overlay/useRetainedOverlayValue';
import { restoreFocusTo } from '../../../hooks/useFocusTrap';

interface EvidenceContextValue {
  openEvidence: (request: EvidenceRequest) => void;
  closeEvidence: () => void;
}

const EvidenceContext = createContext<EvidenceContextValue | null>(null);

export function EvidenceProvider({ children, pageName, links = true }: {
  children: React.ReactNode;
  /** The page on screen: every evidence drawer's eyebrow. */
  pageName?: string;
  /** Rows link to the role page and Greenhouse. False on pages where those are out of reach (the public landing). */
  links?: boolean;
}) {
  const [request, setRequest] = useState<EvidenceRequest | null>(null);
  // The element the drill-down came from — the KPI tile, table row, heatmap
  // cell or chart bar the user was on. A footer action usually opens a second
  // overlay, and that overlay's focus trap remembers whatever holds focus the
  // moment it mounts. By then the footer button is on its way out, so the
  // keyboard would land on <body> when the second overlay closes. Remember the
  // real trigger here and hand focus back to it before the action runs.
  const triggerRef = useRef<HTMLElement | null>(null);
  const openEvidence = useCallback((next: EvidenceRequest) => {
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setRequest(next);
  }, []);
  const closeEvidence = useCallback(() => setRequest(null), []);
  const value = useMemo(() => ({ openEvidence, closeEvidence }), [openEvidence, closeEvidence]);
  // Keep the last request while the drawer animates closed.
  const shown = useRetainedOverlayValue(request);
  // The drawer still closes first and runs the action second; focus simply
  // moves back to the trigger in between. A trigger that has left the DOM
  // gets nothing, and the action runs as before.
  const actions = useMemo<EvidenceAction[] | undefined>(
    () => shown?.actions?.map(action => ({
      label: action.label,
      onSelect: () => {
        restoreFocusTo(triggerRef.current);
        action.onSelect();
      },
    })),
    [shown],
  );
  return (
    <EvidenceContext.Provider value={value}>
      <EvidencePageNameContext.Provider value={pageName ?? null}>
        {children}
        {shown && (
          <EvidenceDrawer
            open={request !== null}
            title={shown.title}
            subtitle={shown.subtitle}
            description={shown.description}
            sectionsNote={shown.sectionsNote}
            sections={shown.sections}
            note={shown.note}
            actions={actions}
            summary={shown?.summary}
            onClose={closeEvidence}
            links={links}
          />
        )}
      </EvidencePageNameContext.Provider>
    </EvidenceContext.Provider>
  );
}

/** Open the shared evidence drawer. Outside a provider (tests, storybook) it is a no-op that warns once. */
export function useEvidence(): EvidenceContextValue {
  const ctx = useContext(EvidenceContext);
  return ctx ?? NOOP;
}

let warned = false;
const NOOP: EvidenceContextValue = {
  openEvidence: () => {
    if (!warned && process.env.NODE_ENV !== 'test') { warned = true; console.warn('[evidence] openEvidence called outside an EvidenceProvider'); }
  },
  closeEvidence: () => {},
};
