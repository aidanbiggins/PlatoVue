/**
 * User Preferences Service
 *
 * Cloud-synced user preferences via Supabase.
 * Preferences are stored in a JSONB column for flexibility.
 *
 * Features:
 * - Syncs across devices (mobile, desktop)
 * - RLS ensures users can only access their own preferences
 * - Graceful fallback if table doesn't exist yet
 */

import { supabase } from '../../lib/supabase';

/**
 * User preferences schema
 * Add new preference fields here as needed
 */
export interface UserPreferences {
  /** Whether AI features are enabled */
  ai_enabled: boolean;
  /** Last used AI provider (for quick restore) */
  ai_provider?: 'openai' | 'anthropic' | 'gemini' | 'openai_compatible';
  /** Last used AI model (the general default) */
  ai_model?: string;
  /** Model for the assistant's quick lane — takes, follow-ups, chips */
  ai_quick_model?: string;
  /** Model for the assistant's deep lane — Deep Dive research */
  ai_deep_model?: string;
  /** The sidebar as this person arranged it (services/navLayout.ts), with the server's `rev`; checked on read. */
  nav_layout?: unknown;
  // Add more preferences as needed
}

const DEFAULT_PREFERENCES: UserPreferences = {
  ai_enabled: true,
};

/**
 * Fetch user preferences from Supabase
 * Returns default preferences if not found or on error
 */
export async function fetchUserPreferences(): Promise<UserPreferences> {
  return (await readPreferences()).prefs;
}

/**
 * The stored preferences, and whether they could be read. `ok` is false when
 * the read failed: the defaults then stand in for display, but must never be
 * written back over what is stored.
 */
async function readPreferences(): Promise<{ ok: boolean; prefs: UserPreferences }> {
  if (!supabase) {
    console.warn('[UserPrefs] Supabase not configured');
    return { ok: false, prefs: DEFAULT_PREFERENCES };
  }

  try {
    const { data, error } = await supabase
      .from('user_preferences')
      .select('preferences')
      .maybeSingle();

    if (error) {
      // Table doesn't exist yet — suppress gracefully
      if (error.code === '42P01' || error.code === 'PGRST116') {
        return { ok: true, prefs: DEFAULT_PREFERENCES };
      }
      console.warn('[UserPrefs] Could not fetch preferences (non-fatal):', error.code, error.message);
      return { ok: false, prefs: DEFAULT_PREFERENCES };
    }

    if (data?.preferences) {
      // Merge with defaults to ensure all fields exist
      return { ok: true, prefs: { ...DEFAULT_PREFERENCES, ...data.preferences } };
    }

    return { ok: true, prefs: DEFAULT_PREFERENCES };
  } catch (err) {
    console.error('[UserPrefs] Unexpected error:', err);
    return { ok: false, prefs: DEFAULT_PREFERENCES };
  }
}

/**
 * Save user preferences: the given keys are merged into what is stored, on
 * the server, in one statement (migration 091), so two savers at once (the
 * AI settings, the sidebar) never write back each other's old values.
 *
 * A key whose value is `undefined` is "not part of this save", never "clear
 * what is stored": a caller that knows only the provider and model must not
 * drop the lane models the settings page saved.
 */
export async function saveUserPreferences(
  preferences: Partial<UserPreferences>
): Promise<boolean> {
  if (!supabase) {
    console.warn('[UserPrefs] Supabase not configured');
    return false;
  }
  const patch = Object.fromEntries(Object.entries(preferences).filter(([, value]) => value !== undefined));
  if (Object.keys(patch).length === 0) return true;
  try {
    const { error } = await supabase.rpc('merge_user_preferences', { p_patch: patch });
    if (error) {
      console.warn('[UserPrefs] Could not save preferences (non-fatal):', error.code, error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[UserPrefs] Unexpected error saving:', err);
    return false;
  }
}

/** What save_nav_layout says: saved as `rev`, or refused because the stored arrangement is at `rev` (and is `layout`). */
export interface NavLayoutSave {
  saved: boolean;
  rev: number;
  layout?: unknown;
}

/**
 * Saves the sidebar arrangement if the stored one is still at `baseRev`
 * (migration 091). The server orders the saves, so no device clock decides
 * which arrangement is newer. Null when the call itself failed.
 */
export async function saveNavLayout(layout: unknown, baseRev: number): Promise<NavLayoutSave | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.rpc('save_nav_layout', { p_layout: layout, p_base_rev: baseRev });
    if (error || !data) return null;
    const result = data as { saved?: unknown; rev?: unknown; layout?: unknown };
    return { saved: result.saved === true, rev: typeof result.rev === 'number' ? result.rev : 0, layout: result.layout ?? undefined };
  } catch {
    return null;
  }
}

/** The stored preferences, and whether they could be read (a failed read is not "nothing saved"). */
export async function readUserPreferences(): Promise<{ ok: boolean; prefs: UserPreferences }> {
  return readPreferences();
}

/**
 * Update a single preference value
 * Convenience wrapper around saveUserPreferences
 */
export async function updatePreference<K extends keyof UserPreferences>(
  key: K,
  value: UserPreferences[K]
): Promise<boolean> {
  return saveUserPreferences({ [key]: value } as Partial<UserPreferences>);
}

/**
 * Get the AI enabled preference
 * Returns true by default
 */
export async function getAiEnabledPreference(): Promise<boolean> {
  const prefs = await fetchUserPreferences();
  return prefs.ai_enabled;
}

/**
 * Set the AI enabled preference
 */
export async function setAiEnabledPreference(enabled: boolean): Promise<boolean> {
  return updatePreference('ai_enabled', enabled);
}

/**
 * Save AI provider preference (for quick restore on other devices).
 *
 * `lanes` is optional so a caller that has only ever known one model keeps
 * working; preferences saved before the lanes existed simply have no lane keys
 * and fall back to `ai_model`.
 */
export async function saveAiProviderPreference(
  provider: UserPreferences['ai_provider'],
  model?: string,
  lanes?: { quickModel?: string; deepModel?: string }
): Promise<boolean> {
  return saveUserPreferences({
    ai_provider: provider,
    ai_model: model,
    ai_quick_model: lanes?.quickModel,
    ai_deep_model: lanes?.deepModel,
  });
}
