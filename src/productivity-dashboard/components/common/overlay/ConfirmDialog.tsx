/**
 * ConfirmDialog — the one confirmation shell.
 *
 * A small `GlassModal` with a cancel + confirm pair in the footer. `tone`
 * decides whether confirm is the primary or the destructive button; `busy`
 * disables both and shows a spinner on confirm.
 */

import React from 'react';
import { Loader2 } from 'lucide-react';
import { BUTTON } from '../buttonStyles';
import { GlassModal } from './GlassModal';

export interface ConfirmDialogProps {
  /** When provided the dialog animates out before unmounting. */
  open?: boolean;
  title: string;
  /** Body copy — one or two sentences saying what happens. */
  children?: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
  /** In-flight: buttons disabled, confirm shows a spinner. */
  busy?: boolean;
  /**
   * Confirm is not available yet — a type-to-confirm field that has not been
   * matched, an unchecked acknowledgement. Cancel stays enabled.
   */
  confirmDisabled?: boolean;
}

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'default',
  onConfirm,
  onCancel,
  busy = false,
  confirmDisabled = false,
}: ConfirmDialogProps) {
  return (
    <GlassModal
      open={open}
      title={title}
      size="sm"
      onClose={busy ? () => {} : onCancel}
      hideClose={busy}
      footer={
        <>
          <button
            type="button"
            className={BUTTON.secondary}
            onClick={onCancel}
            disabled={busy}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={tone === 'danger' ? BUTTON.danger : BUTTON.primary}
            onClick={onConfirm}
            disabled={busy || confirmDisabled}
            aria-busy={busy || undefined}
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            {confirmLabel}
          </button>
        </>
      }
    >
      {busy && <p role="status" className="sr-only">Working. Please keep this window open.</p>}
      {typeof children === 'string' ? (
        <p className="text-sm text-foreground leading-relaxed">{children}</p>
      ) : (
        children
      )}
    </GlassModal>
  );
}

export default ConfirmDialog;
