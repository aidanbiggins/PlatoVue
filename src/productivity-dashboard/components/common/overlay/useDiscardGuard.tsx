/**
 * useDiscardGuard — an editor with unsaved changes asks before it closes.
 *
 * Route every way out of the editor (X, Escape, a backdrop tap, Back, a
 * pull-down, Cancel) through `requestClose`. With nothing changed it closes
 * at once; with changes it opens the shared ConfirmDialog first. Render
 * `dialog` next to the editor.
 *
 *   const guard = useDiscardGuard({ dirty, onDiscard: onClose });
 *   <GlassModal onClose={guard.requestClose} …>…</GlassModal>
 *   {guard.dialog}
 */

import React, { useCallback, useState } from 'react';
import { ConfirmDialog } from './ConfirmDialog';

export interface DiscardGuardOptions {
  /** True while the editor holds changes that are not saved. */
  dirty: boolean;
  /** Close the editor for real. */
  onDiscard: () => void;
  title?: string;
  message?: string;
}

export function useDiscardGuard({
  dirty,
  onDiscard,
  title = 'Discard your changes?',
  message = 'What you changed here has not been saved.',
}: DiscardGuardOptions) {
  const [asking, setAsking] = useState(false);

  const requestClose = useCallback(() => {
    if (dirty) setAsking(true);
    else onDiscard();
  }, [dirty, onDiscard]);

  const dialog = (
    <ConfirmDialog
      open={asking}
      title={title}
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      tone="danger"
      onConfirm={() => {
        setAsking(false);
        onDiscard();
      }}
      onCancel={() => setAsking(false)}
    >
      {message}
    </ConfirmDialog>
  );

  return { requestClose, dialog, asking };
}

export default useDiscardGuard;
