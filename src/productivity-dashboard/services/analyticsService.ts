/**
 * Lightweight product analytics — fire-and-forget event tracking.
 * Events are stored in Supabase (product_analytics table).
 * No PII, no cookies, no third-party SDKs.
 */

import { getSupabaseClient } from '../../lib/supabase';

type EventType =
  | 'session_started'
  | 'tab_view'
  | 'csv_upload'
  | 'brief_opened'
  | 'ai_query'
  | 'drill_down'
  | 'import_guide'
  | 'capacity_planning_started'
  | 'rebalance_decision'
  | 'rebalance_export'
  | 'follow_through_updated'
  | 'weekly_planning_session'
  | 'planning_session_completed'
  | 'tab_error'
  | 'first_run_shown'
  | 'sample_data_loaded'
  | 'gh_connect_started'
  | 'gh_connect_succeeded'
  | 'gh_connect_failed'
  | 'csv_import_started'
  | 'csv_import_succeeded'
  | 'csv_import_failed'
  | 'gh_steps_copied'
  | 'page_reloaded';

// ===== SESSION ID =====

const SESSION_STORAGE_KEY = 'platovue_session_id';

/**
 * Get or create a session ID for analytics correlation.
 * Lazy-init in sessionStorage — survives page navigations, resets on tab close.
 */
export function getOrCreateSessionId(): string {
  let sessionId = sessionStorage.getItem(SESSION_STORAGE_KEY);
  if (!sessionId) {
    sessionId = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    sessionStorage.setItem(SESSION_STORAGE_KEY, sessionId);
  }
  return sessionId;
}

/**
 * Track a product analytics event. Fire-and-forget — never throws,
 * never blocks the caller. Silently skips if not authenticated.
 */
export function trackEvent(
  eventType: EventType,
  properties?: Record<string, unknown>
): void {
  // Intentionally async but not awaited — fire and forget
  void (async () => {
    try {
      const client = getSupabaseClient();
      if (!client) return;

      const { data: { session } } = await client.auth.getSession();
      if (!session?.user) return;

      // Get org_id from localStorage (set by AuthProvider on login)
      const orgId = localStorage.getItem('current_org_id');
      if (!orgId) return;

      await client.from('product_analytics').insert({
        organization_id: orgId,
        user_id: session.user.id,
        event_type: eventType,
        event_properties: {
          session_id: getOrCreateSessionId(),
          ...properties,
        },
      });
    } catch (err) {
      // Analytics must never break the app
      console.warn('[Analytics] Failed to track event:', eventType, err);
    }
  })();
}
