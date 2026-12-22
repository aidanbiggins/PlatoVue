/**
 * WhereToStartCard — a one-time card below the page header after a workspace's first
 * import or Greenhouse sync: one row per role, each naming the page that
 * role should open first, plus the page finder.
 *
 * It shows once per person. The shell marks it due when this person saw the
 * first-run screen (nothing loaded yet) in an organization, and it shows when
 * data arrives in that same organization; Dismiss is
 * remembered in this browser and in the person's saved preferences, so it
 * does not come back on another device. It never renders on a login-free
 * share (those pages sit outside the shell).
 *
 * On the desktop Command Center the shell hands it the first visit's roles
 * (FirstVisitRoles): the card leads with them and the role links fold under
 * "New here? Pick your role". Everywhere else it is the card above.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { Disclosure, IconButton } from '../common/controls';
import { PanelTitle } from './HeadingsV2';
import { InAppLink } from './common/InAppLink';
import { pageQuestion } from './pageMeta';
import { useIsMobile } from '../../hooks/useIsMobile';
import { readUserPreferences, saveUserPreferences, type UserPreferences } from '../../services/userPreferencesService';
import type { FinderTarget } from './pageFinderIndex';

/** The preference key beside nav_layout. */
export const WHERE_TO_START_PREF = 'where_to_start_dismissed';

type Stage = 'pending' | 'dismissed' | null;

// A dismissal belongs to the person; "due" belongs to the person in one org,
// so seeing an empty org never shows the card in another one.
const dismissedKey = (userId: string) => `platovue_where_to_start:${userId}`;
const pendingKey = (userId: string, orgId: string) => `platovue_where_to_start:${userId}:${orgId}`;

function readStage(userId: string | null | undefined, orgId: string | null | undefined): Stage {
  if (!userId) return null;
  try {
    if (localStorage.getItem(dismissedKey(userId)) === 'dismissed') return 'dismissed';
    if (!orgId) return null;
    return localStorage.getItem(pendingKey(userId, orgId)) === 'pending' ? 'pending' : null;
  } catch {
    return null;
  }
}

/** Fired when this person's dismissal is written, so a page beside the card (the Command Center tip) can follow it. */
const STAGE_CHANGED_EVENT = 'platovue:where-to-start-changed';

function writeDismissed(userId: string) {
  try { localStorage.setItem(dismissedKey(userId), 'dismissed'); } catch { /* private mode: the saved preference still holds a dismissal */ }
  try { window.dispatchEvent(new Event(STAGE_CHANGED_EVENT)); } catch { /* no window: nothing is listening */ }
}

/**
 * Whether the Where to start card is due for this person in this org, read
 * from the same keys the card's own hook writes, and following its dismissal.
 * The Command Center holds its evidence tip back while this is true, so two
 * first-visit notices do not stack above the hires.
 */
export function useWhereToStartPending(userId: string | null | undefined, orgId: string | null | undefined): boolean {
  const [pending, setPending] = useState(() => readStage(userId, orgId) === 'pending');
  useEffect(() => {
    const read = () => setPending(readStage(userId, orgId) === 'pending');
    read();
    window.addEventListener(STAGE_CHANGED_EVENT, read);
    return () => window.removeEventListener(STAGE_CHANGED_EVENT, read);
  }, [userId, orgId]);
  return pending;
}

function writePending(userId: string, orgId: string) {
  try { localStorage.setItem(pendingKey(userId, orgId), 'pending'); } catch { /* private mode: due for this visit only */ }
}

/**
 * Whether the card is due for this person, and how to dismiss it.
 *
 * - `orgId`: the organization on screen. Due and shown are both per org.
 * - `sawFirstRun`: the first-run screen (uploader or Greenhouse sync) is on
 *   screen with nothing loaded. That marks the card due in this org.
 * - `hasData`: this org now has data. The card shows only then.
 */
export function useWhereToStart(userId: string | null | undefined, orgId: string | null | undefined, sawFirstRun: boolean, hasData: boolean) {
  // The stage is held with the person and org it was read for, so the render
  // right after an org switch never shows the last org's answer.
  const scope = `${userId ?? ''}:${orgId ?? ''}`;
  const [held, setHeld] = useState<{ scope: string; stage: Stage }>(() => ({ scope, stage: readStage(userId, orgId) }));
  const stage: Stage = held.scope === scope ? held.stage : readStage(userId, orgId);
  const setStage = useCallback((next: Stage) => setHeld({ scope, stage: next }), [scope]);

  useEffect(() => { setStage(readStage(userId, orgId)); }, [userId, orgId, setStage]);

  // The first-run screen marks the card due here, unless it was dismissed before.
  useEffect(() => {
    if (!userId || !orgId || !sawFirstRun) return;
    if (readStage(userId, orgId) === 'dismissed') return;
    writePending(userId, orgId);
    setStage('pending');
  }, [userId, orgId, sawFirstRun, setStage]);

  // Dismissed on another device: the saved preference says so.
  useEffect(() => {
    if (!userId || stage !== 'pending' || !hasData) return;
    let cancelled = false;
    void readUserPreferences().then(result => {
      if (cancelled || !result?.ok) return;
      if ((result.prefs as unknown as Record<string, unknown>)[WHERE_TO_START_PREF] === true) {
        writeDismissed(userId);
        setStage('dismissed');
      }
    }).catch(() => { /* a failed read changes nothing */ });
    return () => { cancelled = true; };
  }, [userId, stage, hasData, setStage]);

  const dismiss = useCallback(() => {
    setStage('dismissed');
    if (!userId) return;
    writeDismissed(userId);
    void saveUserPreferences({ [WHERE_TO_START_PREF]: true } as unknown as Partial<UserPreferences>);
  }, [userId, setStage]);

  return { show: stage === 'pending' && hasData, dismiss };
}

interface StartLink {
  label: string;
  /** The page's sidebar id, for its question (pageMeta.ts). */
  navId: string;
  target: FinderTarget;
}

const ROWS: ReadonlyArray<{ role: string; links: StartLink[]; hint?: string }> = [
  {
    role: 'TA leader',
    links: [
      { label: 'Command Center', navId: 'group:command-center', target: { kind: 'tab', tab: 'command-center' } },
      { label: 'Overview', navId: 'diagnose:overview', target: { kind: 'page', id: 'overview' } },
    ],
  },
  {
    role: 'Recruiter',
    links: [
      { label: 'Open req status', navId: 'tab:open-req-status', target: { kind: 'tab', tab: 'open-req-status' } },
      { label: 'Productivity', navId: 'diagnose:activity', target: { kind: 'page', id: 'activity' } },
    ],
  },
  {
    role: 'Hiring manager',
    links: [
      // Straight to the view a hiring manager works from: who is waiting on them.
      { label: 'Hiring managers › Pending actions', navId: 'diagnose:hiring-managers', target: { kind: 'path', path: '/diagnose/hiring-managers?tab=actions' } },
      { label: 'Interview calendar', navId: 'diagnose:interview-calendar', target: { kind: 'page', id: 'interview-calendar' } },
    ],
  },
  {
    role: 'Exec',
    links: [
      { label: 'Leader View', navId: 'tab:leader-view', target: { kind: 'tab', tab: 'leader-view' } },
    ],
  },
];

interface WhereToStartCardProps {
  onGo: (target: FinderTarget) => void;
  onOpenFinder: () => void;
  onDismiss: () => void;
  /** A member an admin restricted: the card names pages they may not open, so it is not shown. */
  hidden?: boolean;
  /**
   * The first visit's "Roles that need you" (FirstVisitRoles), on the desktop
   * Command Center only. With it the card leads with the roles and the
   * pick-your-role links fold under it; Dismiss still hides the whole card.
   */
  roles?: React.ReactNode;
}

/** The page finder's shortcut as this platform writes it. */
const finderShortcut = (): string => {
  const platform = typeof navigator === 'undefined' ? '' : `${navigator.platform || ''} ${navigator.userAgent || ''}`;
  return /Mac|iPhone|iPad/i.test(platform) ? '⌘K' : 'Ctrl+K';
};

export function WhereToStartCard({ onGo, onOpenFinder, onDismiss, hidden = false, roles }: WhereToStartCardProps) {
  const isMobile = useIsMobile();
  // On a phone the card is one line until the reader asks for the roles.
  const [expanded, setExpanded] = useState(false);
  if (hidden) return null;
  // Using any link is the answer to "where do I start": the card is done.
  const go = (target: FinderTarget) => { onGo(target); onDismiss(); };
  const openFinder = () => { onOpenFinder(); onDismiss(); };

  // The pick-your-role links and the page finder: the whole card, or folded under the first visit's roles.
  const links = (
    <>
      <ul className="mt-3 divide-y divide-border/60">
        {ROWS.map(row => (
          <li key={row.role} className="flex flex-col gap-1 py-2 md:flex-row md:items-baseline md:gap-4">
            <span className="shrink-0 text-sm font-medium text-foreground md:w-32">{row.role}</span>
            <span className="min-w-0 flex-1 space-y-1">
              {/* Each page with its own question under it, so a question is never read as belonging to the page beside it. */}
              {row.links.map(link => {
                const question = pageQuestion(link.navId);
                return (
                  <span key={link.label} className="block">
                    <InAppLink tone="primary" onClick={() => go(link.target)} title={question ?? undefined} className="text-sm font-medium">
                      {link.label}
                      <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                    </InAppLink>
                    {question && <span className="block text-xs text-muted-foreground">{question}</span>}
                  </span>
                );
              })}
              {row.hint && <span className="block text-xs text-muted-foreground">{row.hint}</span>}
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-2 border-t border-border/60 pt-2">
        <button
          type="button"
          onClick={openFinder}
          className="min-h-[44px] rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          Find any page
          {/* A keyboard shortcut means nothing on a phone. */}
          <span className="hidden md:inline">: <kbd className="rounded border border-border px-1.5 text-xs">{finderShortcut()}</kbd></span>
        </button>
      </div>
    </>
  );

  if (isMobile && !expanded) {
    return (
      <section aria-label="Where to start" className="mb-4 flex items-center gap-1 rounded-lg border border-border bg-card pl-4" data-testid="where-to-start">
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-expanded={false}
          className="flex min-h-[44px] flex-1 items-center justify-between gap-2 rounded-sm text-left text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          New here? Pick your role
          <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        </button>
        <IconButton aria-label="Dismiss Where to start" onClick={onDismiss}>
          <X className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      </section>
    );
  }

  if (roles && !isMobile) {
    return (
      <section aria-label="Where to start" className="mb-4 rounded-lg border border-border bg-card p-4" data-testid="where-to-start">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">{roles}</div>
          <IconButton aria-label="Dismiss Where to start" onClick={onDismiss}>
            <X className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        </div>
        <Disclosure summary="New here? Pick your role" variant="inline" className="mt-2 border-t border-border/60 pt-2">
          {links}
        </Disclosure>
      </section>
    );
  }

  return (
    <section aria-labelledby="where-to-start-title" className="mb-4 rounded-lg border border-border bg-card p-4" data-testid="where-to-start">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <PanelTitle id="where-to-start-title">Where to start</PanelTitle>
          <p className="mt-1 text-sm text-muted-foreground">Your data is in. Pick your role to see the page to open first.</p>
        </div>
        <IconButton aria-label="Dismiss Where to start" onClick={onDismiss}>
          <X className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      </div>
      {links}
    </section>
  );
}

export default WhereToStartCard;
