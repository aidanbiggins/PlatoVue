/**
 * SharedTargetsNotice — the one short warning a page shows when the
 * workspace's shared target start dates did not load, with Retry. It says
 * what failed and what the page shows meanwhile, in one compact line, so it
 * can sit at the top of a phone's page without pushing the answer away.
 *
 *   {targets.error && <SharedTargetsNotice onRetry={targets.reload} />}
 *   {targets.error && <SharedTargetsNotice onRetry={targets.reload} fallback={pageOwnWords} />}
 */
import React from 'react';
import { Notice } from '../../common/controls';

/** Open req status's words for what each role shows meanwhile. */
export const SHARED_TARGETS_FALLBACK = 'Each role shows "Target not loaded" until they do; nothing has been changed.';

interface SharedTargetsNoticeProps {
  /** Reads the shared targets again (useOpenReqTargets().reload). */
  onRetry: () => unknown;
  /** What this page shows until they load, in its own words. Default: Open req status's. */
  fallback?: React.ReactNode;
  className?: string;
}

export function SharedTargetsNotice({ onRetry, fallback = SHARED_TARGETS_FALLBACK, className }: SharedTargetsNoticeProps) {
  // Retry ends the sentence instead of taking a row of its own: on a phone a
  // separate action row made this one warning about 140px tall.
  return (
    <Notice compact tone="warning" className={className}>
      <span className="text-sm font-medium text-foreground">Shared target dates did not load.</span> {fallback}{' '}
      <button type="button" onClick={() => void onRetry()} className="-my-3 inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-1 text-sm font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50">Retry</button>
    </Notice>
  );
}

export default SharedTargetsNotice;
