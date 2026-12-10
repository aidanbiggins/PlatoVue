/**
 * ShareReportButton
 *
 * "Send a link": the boss has no PlatoVue login, so the report travels as a
 * snapshot behind a random token. This is the sender's side — pick an expiry,
 * create the link, copy it, and revoke it later.
 *
 * The pack handed in is the unmasked one. `maskNames` says whether privacy
 * mode is on; `reportShareService` applies the same pseudonymiser the panel
 * uses, so the shared copy reads exactly like the sender's screen. New-hire
 * names never travel, masked or not, and the modal says so.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Link2 } from 'lucide-react';
import { useAuth } from '../../../../contexts/AuthContext';
import { Button, Input } from '../../common/controls';
import { Segmented } from '../../common/controls/Segmented';
import { ConfirmDialog, GlassModal, IconButton } from '../../common/overlay';
import { BUTTON } from '../../common/buttonStyles';
import { LabelTitle } from '../HeadingsV2';
import {
  createHiringUpdateShare,
  listMyShares,
  revokeShare,
  DEFAULT_SHARE_EXPIRY_DAYS,
  SHARE_EXPIRY_DAYS,
  HIRING_UPDATE_KIND,
  type CreatedShare,
  type ShareListItem,
} from '../../../services/reportShareService';
import type { WeeklyHiringUpdatePack } from '../../../services/weeklyHiringUpdateService';

/** Any report that can travel as a snapshot: what kind it is, and how to create the row. */
export interface ShareMode {
  value: string;
  label: string;
  /** One sentence under the picker for this mode. */
  description: string;
  /** Present when the mode cannot be offered right now; shown instead of the option. */
  disabledReason?: string;
}

export interface ShareRecipe {
  kind: string;
  /** One sentence for the modal: what leaves the workspace when the link is made. */
  description: string;
  /** Optional choice of what the link is (snapshot or live). The first is the default. */
  modes?: ShareMode[];
  create: (expiresInDays: number, mode?: string) => Promise<CreatedShare>;
}

export interface ShareReportButtonProps {
  /** The weekly hiring update, the button's original report. */
  pack?: WeeklyHiringUpdatePack;
  orgName?: string;
  /** Privacy mode is on: person names are pseudonymised in the snapshot. */
  maskNames?: boolean;
  /** Any other report kind. Takes precedence over `pack`. */
  share?: ShareRecipe;
  /**
   * Whether the dialog is open, when the page holds that state (a ⋯ item
   * opens it). Left out, the button keeps its own state as before.
   */
  open?: boolean;
  /** Every open and close: the button's tap, Cancel, Done, Escape, Back. */
  onOpenChange?: (open: boolean) => void;
  /** No "Send a link" button: the page opens the dialog through `open`. */
  hideTrigger?: boolean;
  /** Once the dialog has finished closing, e.g. to hand focus back to the ⋯ button. */
  onAfterClose?: () => void;
}

type ExpiryValue = '7' | '30' | '90';

const EXPIRY_OPTIONS = SHARE_EXPIRY_DAYS.map((days) => ({
  value: String(days) as ExpiryValue,
  label: `${days} days`,
}));

function formatDay(date: Date): string {
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function ShareReportButton({ pack, orgName, maskNames = false, share, open: openProp, onOpenChange, hideTrigger = false, onAfterClose }: ShareReportButtonProps) {
  const { currentOrg } = useAuth();
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openProp ?? ownOpen;
  const [expiry, setExpiry] = useState<ExpiryValue>(String(DEFAULT_SHARE_EXPIRY_DAYS) as ExpiryValue);
  const modes = share?.modes?.filter((mode) => !mode.disabledReason) ?? [];
  const [mode, setMode] = useState<string>(modes[0]?.value ?? '');
  const currentMode = modes.find((option) => option.value === mode) ?? modes[0];
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedShare | null>(null);
  const [copied, setCopied] = useState(false);
  /** Which listed link was just copied, so its button can say so for a moment. */
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [shares, setShares] = useState<ShareListItem[] | null>(null);
  const [sharesError, setSharesError] = useState<string | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<ShareListItem | null>(null);
  const [revoking, setRevoking] = useState(false);

  // A fresh form each time the dialog opens, from its own button or from the
  // page. Reset while rendering, so the last link never shows for a frame.
  const [shownOpen, setShownOpen] = useState(open);
  if (shownOpen !== open) {
    setShownOpen(open);
    if (open) {
      setCreated(null);
      setError(null);
      setCopied(false);
      setExpiry(String(DEFAULT_SHARE_EXPIRY_DAYS) as ExpiryValue);
      setMode(modes[0]?.value ?? '');
    }
  }

  const setOpen = useCallback((next: boolean) => {
    if (openProp === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  }, [openProp, onOpenChange]);

  const orgId = currentOrg?.id ?? null;
  const resolvedOrgName = orgName ?? currentOrg?.name ?? null;
  const kind = share?.kind ?? HIRING_UPDATE_KIND;

  const refreshShares = useCallback(async () => {
    if (!orgId) return;
    setSharesError(null);
    try {
      setShares(await listMyShares(kind, orgId));
    } catch (e) {
      setShares([]);
      setSharesError(e instanceof Error ? e.message : 'Could not load your links');
    }
  }, [orgId, kind]);

  useEffect(() => {
    if (!open) return;
    setShares(null);
    void refreshShares();
  }, [open, refreshShares]);

  const handleCreate = useCallback(async () => {
    if (!orgId) {
      setError('No organization is selected');
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const made = share
        ? await share.create(Number(expiry), currentMode?.value)
        : await createHiringUpdateShare({
          pack: pack!,
          organizationId: orgId,
          orgName: resolvedOrgName,
          expiresInDays: Number(expiry),
          maskNames,
        });
      setCreated(made);
      setCopied(false);
      void refreshShares();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the link');
    } finally {
      setCreating(false);
    }
  }, [orgId, pack, share, currentMode, resolvedOrgName, expiry, maskNames, refreshShares]);

  const handleCopy = useCallback(async () => {
    if (!created) return;
    try {
      await navigator.clipboard?.writeText(created.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      setError('Could not copy the link. Select it and copy manually.');
    }
  }, [created]);

  const handleCopyExisting = useCallback(async (share: ShareListItem) => {
    try {
      await navigator.clipboard?.writeText(share.url);
      setCopiedId(share.id);
      setTimeout(() => setCopiedId((current) => (current === share.id ? null : current)), 2000);
    } catch {
      setSharesError('Could not copy the link. Open it and copy the address instead.');
    }
  }, []);

  const handleRevoke = useCallback(async () => {
    if (!pendingRevoke) return;
    setRevoking(true);
    try {
      await revokeShare(pendingRevoke.id);
      if (created?.id === pendingRevoke.id) setCreated(null);
      setPendingRevoke(null);
      await refreshShares();
    } catch (e) {
      setSharesError(e instanceof Error ? e.message : 'Could not revoke the link');
      setPendingRevoke(null);
    } finally {
      setRevoking(false);
    }
  }, [pendingRevoke, created, refreshShares]);

  return (
    <>
      {!hideTrigger && (
        <Button icon={Link2} onClick={() => setOpen(true)} fullWidthOnMobile>
          Send a link
        </Button>
      )}

        <GlassModal
          open={open}
          title="Send a link"
          size="sm"
          description="Anyone with the link can read this report. No PlatoVue login needed."
          onClose={() => setOpen(false)}
          onAfterClose={onAfterClose}
          footer={
            created ? (
              <button type="button" className={BUTTON.secondary} onClick={() => setOpen(false)}>
                Done
              </button>
            ) : (
              <>
                <button type="button" className={BUTTON.secondary} onClick={() => setOpen(false)}>
                  Cancel
                </button>
                <Button variant="primary" loading={creating} onClick={handleCreate} disabled={!orgId}>
                  Create link
                </Button>
              </>
            )
          }
        >
          {!created && (
            <div className="space-y-4">
              {share?.modes && share.modes.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-2">What the link shows</p>
                  {modes.length > 1 ? (
                    <Segmented ariaLabel="What the link shows" value={currentMode?.value ?? ''} onChange={setMode} options={modes.map((option) => ({ value: option.value, label: option.label }))} />
                  ) : (
                    <p className="text-sm text-foreground">{currentMode?.label}</p>
                  )}
                  {currentMode && <p className="text-xs text-muted-foreground mt-2">{currentMode.description}</p>}
                  {share.modes.filter((option) => option.disabledReason).map((option) => (
                    <p key={option.value} className="text-xs text-muted-foreground mt-1">{option.label}: {option.disabledReason}</p>
                  ))}
                </div>
              )}
              <div>
                <p className="text-xs font-medium text-muted-foreground mb-2">
                  Link expires in
                </p>
                <Segmented
                  ariaLabel="Link expires in"
                  value={expiry}
                  onChange={setExpiry}
                  options={EXPIRY_OPTIONS}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {share?.description ?? 'Names are masked if privacy mode is on; new-hire names are never included.'}
              </p>
            </div>
          )}

          {created && (
            <div className="space-y-3" data-testid="share-created">
              <p className="text-sm text-foreground">
                Link created. It stops working on {formatDay(created.expiresAt)}.
              </p>
              <Input
                readOnly
                value={created.url}
                aria-label="Share link"
                onFocus={(e) => e.currentTarget.select()}
                trailingSlot={
                  <IconButton aria-label={copied ? 'Link copied' : 'Copy link'} onClick={handleCopy}>
                    {copied ? <Check className="w-4 h-4 text-success" /> : <Copy className="w-4 h-4" />}
                  </IconButton>
                }
              />
              <div className="flex items-center gap-3">
                {copied && <span className="text-xs text-success">Copied</span>}
                <a
                  href={created.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={BUTTON.link}
                >
                  <ExternalLink className="w-4 h-4" aria-hidden="true" />
                  Open
                </a>
              </div>
            </div>
          )}

          {error && (
            <p className="text-sm text-destructive mt-4" role="alert">
              {error}
            </p>
          )}

          <div className="mt-6">
            <LabelTitle className="mb-3 pb-2 border-b border-border/50">Links you&apos;ve shared</LabelTitle>
            {shares === null && (
              <div className="space-y-2" aria-hidden="true">
                <div className="h-10 rounded-lg bg-muted/50 animate-pulse" />
                <div className="h-10 rounded-lg bg-muted/50 animate-pulse" />
              </div>
            )}
            {sharesError && (
              <p className="text-sm text-destructive" role="alert">{sharesError}</p>
            )}
            {shares !== null && !sharesError && shares.length === 0 && (
              <p className="text-sm text-muted-foreground">You have not shared this report yet.</p>
            )}
            {shares !== null && shares.length > 0 && (
              <ul className="space-y-3">
                {shares.map((share) => (
                  <li key={share.id} className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm text-foreground truncate">{share.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {`Created ${formatDay(share.createdAt)} · `}
                        {share.revokedAt
                          ? 'Revoked'
                          : share.isLive
                            ? `Expires ${formatDay(share.expiresAt)}`
                            : 'Expired'}
                        {` · ${share.viewCount} ${share.viewCount === 1 ? 'view' : 'views'}`}
                      </p>
                    </div>
                    {share.isLive && (
                      <div className="flex shrink-0 items-center gap-1">
                        <IconButton aria-label={copiedId === share.id ? 'Link copied' : `Copy link for ${share.title}`} onClick={() => void handleCopyExisting(share)}>
                          {copiedId === share.id ? <Check className="w-4 h-4 text-success" /> : <Copy className="w-4 h-4" />}
                        </IconButton>
                        <a href={share.url} target="_blank" rel="noopener noreferrer" className={BUTTON.link} aria-label={`Open ${share.title}`}>
                          <ExternalLink className="w-4 h-4" aria-hidden="true" />
                        </a>
                        <button
                          type="button"
                          className={BUTTON.link}
                          onClick={() => setPendingRevoke(share)}
                        >
                          Revoke
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </GlassModal>

        <ConfirmDialog
          open={!!pendingRevoke}
          title="Revoke this link?"
          confirmLabel="Revoke link"
          tone="danger"
          busy={revoking}
          onCancel={() => setPendingRevoke(null)}
          onConfirm={handleRevoke}
        >
          <p className="text-sm text-muted-foreground">
            Anyone who opens it after this sees &ldquo;This link is no longer available.&rdquo; It cannot be
            switched back on.
          </p>
        </ConfirmDialog>
    </>
  );
}

export default ShareReportButton;
