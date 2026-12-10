/**
 * The one way a candidate is printed on screen.
 *
 * A table wraps itself in <CandidateNamesScope candidateIds={idsOnThisPage}>:
 * one request for the page, one notice line when names are hidden or could
 * not load. Each cell renders <CandidateLabel>, which reads the page's names
 * from the scope, applies the "Mask data" display setting, opens the
 * candidate's page in the app, and adds the Greenhouse link when both ids are
 * known. Without a name the label is the truthful id-derived one
 * ("Application 10000001", "Candidate 42"). Only the application id travels
 * in the page's address, never the label.
 */
import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { EntityLink, entityPath, useEntityLinksOn, useEntityPageOpen } from './EntityLink';
import { useAuth } from '../../../../contexts/AuthContext';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useCandidateNames } from '../../../hooks/useCandidateNames';
import { DemoCandidateNamesContext } from '../../../hooks/demoCandidateNames';
import { organizationHasCandidateNames, prefetchCandidateNames, type CandidateNamesStatus } from '../../../services/candidateNamesService';
import { candidateRowLabel, greenhouseApplicationUrl } from '../../../services/atsLinks';

interface ScopeValue {
  names: Map<string, string>;
  status: CandidateNamesStatus;
  loading: boolean;
}

const EMPTY_SCOPE: ScopeValue = { names: new Map(), status: 'ok', loading: false };
const ScopeContext = createContext<ScopeValue>(EMPTY_SCOPE);

export function useCandidateNamesScope(): ScopeValue {
  return useContext(ScopeContext);
}

/** One line per table, never per row. Shown only when there is something to say. */
export function CandidateNamesNotice({ status }: { status: CandidateNamesStatus }) {
  const { currentOrg, canViewCandidateNames, candidateNameLevel, userRole } = useAuth();
  const [orgHasNames, setOrgHasNames] = useState<boolean | null>(null);
  // A page that supplies its own names (the landing's example data) asks the server nothing.
  const demo = useContext(DemoCandidateNamesContext) !== null;
  const orgId = demo ? null : currentOrg?.id ?? null;
  useEffect(() => {
    let live = true;
    if (orgId) {
      organizationHasCandidateNames(orgId).then((v) => { if (live) setOrgHasNames(v); });
    } else {
      setOrgHasNames(null);
    }
    return () => { live = false; };
  }, [orgId, canViewCandidateNames]);

  if (status === 'unavailable') {
    return <p className="text-xs text-muted-foreground" role="status">Names could not be loaded right now.</p>;
  }
  if (status === 'denied' && orgHasNames === true) {
    return (
      <p className="text-xs text-muted-foreground" role="status">
        Candidate names are hidden for your account. An organization admin can grant View candidate names.
      </p>
    );
  }
  // Granted, but the organization holds no names yet: say so, and tell an
  // admin where the switch is, rather than printing ids in silence.
  // Initials only: say so once, so "J…S" is read as a clue, not a glitch.
  if (status === 'ok' && candidateNameLevel === 'initials' && orgHasNames === true) {
    return (
      <p className="text-xs text-muted-foreground" role="status">
        Candidate names show as initials for your account. An organization admin can grant full names.
      </p>
    );
  }
  if (status === 'ok' && canViewCandidateNames && orgHasNames === false) {
    return (
      <p className="text-xs text-muted-foreground" role="status">
        {userRole === 'admin'
          ? 'No candidate names are stored for this organization yet. Turn on Ingest candidate names in Settings, Data, Greenhouse, or store names when importing a CSV.'
          : 'No candidate names are stored for this organization yet.'}
      </p>
    );
  }
  return null;
}

export function CandidateNamesScope({ candidateIds, prefetchIds, children, notice = true, loadingRef }: {
  candidateIds: readonly string[];
  /** Ids the viewer is likely to see next (the next page); fetched once this page has its names. */
  prefetchIds?: readonly string[];
  children: React.ReactNode;
  notice?: boolean;
  /** Kept current with whether this page's names are still on their way, for a caller that holds its layout until they land. */
  loadingRef?: React.MutableRefObject<boolean>;
}) {
  const { currentOrg, canViewCandidateNames } = useAuth();
  const { names, status, loading } = useCandidateNames(candidateIds);
  if (loadingRef) loadingRef.current = loading;
  const value = useMemo<ScopeValue>(() => ({ names, status, loading }), [names, status, loading]);
  // Example names (DemoCandidateNamesContext) are all there is: nothing to prefetch.
  const demo = useContext(DemoCandidateNamesContext) !== null;
  const orgId = demo ? null : currentOrg?.id ?? null;
  const prefetchKey = (prefetchIds ?? []).join('\u0001');
  useEffect(() => {
    if (!orgId || !canViewCandidateNames || loading || status !== 'ok' || !prefetchKey) return;
    prefetchCandidateNames(orgId, prefetchKey.split('\u0001'));
  }, [orgId, canViewCandidateNames, loading, status, prefetchKey]);
  return (
    <ScopeContext.Provider value={value}>
      {notice && <CandidateNamesNotice status={status} />}
      {children}
    </ScopeContext.Provider>
  );
}

/** The label for a row, with the mask applied to a real name. Use inside a scope. */
export function useCandidateLabel(candidateId: string): { label: string; hasName: boolean; pending: boolean } {
  const { names, loading } = useCandidateNamesScope();
  const { mask } = useMask();
  const name = names.get(candidateId) ?? null;
  // An initials-only reader gets "J…S" and nothing more: the initials are the
  // clue, and the application number beside them was noise (owner, 2026-10-08).
  const label = candidateRowLabel(name, candidateId);
  return { label: name ? mask(label) : label, hasName: Boolean(name), pending: loading && !name };
}

export interface CandidateLabelProps {
  candidateId: string;
  atsCandidateId?: string | null;
  /**
   * Link the label. Default true: the name opens the candidate's page in the
   * app, with the Greenhouse record as a small mark beside it; where the page
   * is out of reach the label is the Greenhouse link, as it always was. False
   * prints the label alone (inside another link or button).
   */
  link?: boolean;
  className?: string;
  /** This page's name, for the candidate page's "Back to <from>". Without it, Back steps back. */
  from?: string;
  /** Called just before the candidate page opens: an overlay closes itself first (the evidence drawer). */
  onOpenPage?: () => void;
}

const LABEL_PLACEHOLDER = (
  <>
    <span className="inline-block h-3.5 w-28 max-w-full rounded bg-muted/70 motion-safe:animate-pulse align-middle" aria-hidden="true" />
    <span className="sr-only">Loading name</span>
  </>
);

/**
 * The label for a row. The name opens the candidate's page (EntityLink) when
 * the app can show one: inside a router, with links on (not a shared link or
 * the public landing, EntityLinksOff), for a reader who may open candidate
 * pages (member access), for an id that may travel in an address
 * (candidatePath), and not on that page already. Everywhere else it is the
 * label as it always was: the Greenhouse link, or the label alone.
 */
export function CandidateLabel(props: CandidateLabelProps) {
  const { candidateId, link = true } = props;
  const linksOn = useEntityLinksOn();
  const inRouter = useInRouterContext();
  const pageOpen = useEntityPageOpen('candidate');
  const path = link && linksOn && inRouter && pageOpen ? entityPath('candidate', candidateId) : null;
  if (path) return <CandidatePageLabel {...props} path={path} />;
  return <AtsLabel candidateId={candidateId} atsCandidateId={props.atsCandidateId ?? null} link={link} className={props.className} />;
}

interface AtsLabelProps {
  candidateId: string;
  atsCandidateId: string | null;
  link: boolean;
  className?: string;
}

/**
 * The same shape as the requisition link beside it: the label is the link,
 * with a small mark after it. A long name wraps like any text and is never
 * cut off; the mark is glued to its last word so it never drops onto a line
 * of its own. While a name is on its way the label is a quiet placeholder
 * rather than the id, so the cell does not flash one text and swap to another.
 */
const AtsLabel = React.forwardRef<HTMLElement, AtsLabelProps>(function AtsLabel({ candidateId, atsCandidateId, link, className }, ref) {
  const { label, pending } = useCandidateLabel(candidateId);
  const url = link ? greenhouseApplicationUrl({ candidate_id: candidateId, ats_candidate_id: atsCandidateId }) : null;
  if (pending && !url) {
    return <span ref={ref} className={className} aria-busy="true">{LABEL_PLACEHOLDER}</span>;
  }
  if (!url) {
    return <span ref={ref} className={`break-words ${className ?? ''}`} title={label}>{label}</span>;
  }
  return (
    <a
      ref={ref as React.Ref<HTMLAnchorElement>}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      // The row itself is usually clickable; opening the ATS is not that click.
      onClick={(event) => event.stopPropagation()}
      aria-label={`Open ${label} in Greenhouse`}
      aria-busy={pending || undefined}
      title={pending ? undefined : `${label} · open in Greenhouse`}
      // Inline padding widens the tap target to 44px without moving the line (a
      // 14px line box is about 16px). A caller that makes the label a box of its
      // own (inline-block min-h-11) sets its height; padding beyond py-3 would grow the row.
      className={`${/(^|\s)(inline-)?(block|flex)(\s|$)/.test(className ?? '') ? 'py-3' : 'py-3.5'} break-words text-foreground hover:text-primary hover:underline underline-offset-2 transition-colors ${className ?? ''}`}
    >
      {pending ? LABEL_PLACEHOLDER : <span>{label}</span>}
      <span className="whitespace-nowrap">{' '}<ExternalLink className="inline w-3.5 h-3.5 -mt-0.5 text-muted-foreground" aria-hidden="true" /></span>
    </a>
  );
});

/**
 * The name as a link to the candidate's page, and the Greenhouse record as a
 * small mark of its own after it. A click on the name opens the page once:
 * a clickable row under it does not also open (EntityLink stops the click).
 *
 * Where a page link cannot go, the label stays the Greenhouse link: inside a
 * button (a button inside a button is not a control), and inside an overlay
 * that does not close itself first (`onOpenPage`), which would stay open over
 * the page it opened. That is read from where the label sits, before the
 * first paint, so the label never shows one shape and swaps to the other.
 */
function CandidatePageLabel({ candidateId, atsCandidateId = null, className, from, onOpenPage, path }: CandidateLabelProps & { path: string }) {
  const location = useLocation();
  const { label, pending } = useCandidateLabel(candidateId);
  const ref = useRef<HTMLElement>(null);
  const [placement, setPlacement] = useState<'unread' | 'page' | 'ats'>('unread');
  const closesItself = Boolean(onOpenPage);
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement ?? null;
    const inButton = !!parent?.closest('button, [role="button"]');
    const inOverlay = !closesItself && !!parent?.closest('[role="dialog"], [aria-modal="true"]');
    setPlacement(inButton || inOverlay ? 'ats' : 'page');
  }, [closesItself]);

  if (placement !== 'page' || location.pathname === path) {
    return <AtsLabel ref={ref} candidateId={candidateId} atsCandidateId={atsCandidateId} link className={className} />;
  }
  const url = greenhouseApplicationUrl({ candidate_id: candidateId, ats_candidate_id: atsCandidateId });
  const name = (
    <EntityLink kind="candidate" id={candidateId} from={from} title={pending ? undefined : label}>
      {pending ? LABEL_PLACEHOLDER : <span className="break-words">{label}</span>}
    </EntityLink>
  );
  return (
    <span ref={ref} className={`break-words ${className ?? ''}`} aria-busy={pending || undefined}>
      {/* The overlay closes, then the page opens: the capture runs before the link's own click. */}
      {onOpenPage ? <span onClickCapture={onOpenPage}>{name}</span> : name}
      {url && (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          // The row itself is usually clickable; opening the ATS is not that click.
          onClick={(event) => event.stopPropagation()}
          aria-label={`Open ${label} in Greenhouse`}
          title={pending ? undefined : `${label} · open in Greenhouse`}
          className="ml-0.5 inline-flex min-h-11 min-w-11 items-center justify-center rounded align-middle text-muted-foreground outline-none transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0 md:min-w-0 md:px-0.5"
        >
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      )}
    </span>
  );
}
