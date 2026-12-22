/**
 * Browser storage written before the candidate-names release could hold
 * names (import diagnostics samples, the legacy Ask cache, manual actions).
 * Purged once per browser on startup and on every sign-out.
 *
 * `platovue_action_states_<datasetId>` is the old per-dataset Mark done
 * store, still wiped here. A member's done states now live on their account
 * (actionStateStore), cached per member under `platovue_action_marks:` (ids
 * and statuses only), which sign-out keeps.
 */
export const LEGACY_PURGE_MARKER = 'platovue_storage_purge_v3';
const LEGACY_PREFIXES = ['platovue_import_diagnostics', 'platovue_ask_cache', 'platovue_manual_actions', 'platovue_action_states'];

export function purgeLegacyLocalStorage(force = false): number {
  let removed = 0;
  try {
    if (!force && localStorage.getItem(LEGACY_PURGE_MARKER)) return 0;
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && LEGACY_PREFIXES.some((prefix) => key === prefix || key.startsWith(`${prefix}:`) || key.startsWith(`${prefix}_`))) keys.push(key);
    }
    for (const key of keys) {
      localStorage.removeItem(key);
      removed += 1;
    }
    localStorage.setItem(LEGACY_PURGE_MARKER, new Date().toISOString());
  } catch {
    // Storage may be unavailable (private mode); nothing to purge then.
  }
  return removed;
}
