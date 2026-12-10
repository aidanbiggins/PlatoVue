/**
 * useJuiceboxDataHealth — the outreach summary Data Health shows: every week
 * PlatoVue holds, the whole team (the master filters do not narrow it), and
 * the facts the panel and the page's fact pack read from it.
 */
import { useMemo } from 'react';
import { useOutreach, useOutreachReload, useOutreachSource } from './useOutreach';
import { juiceboxHealthFacts, juiceboxHeldWindow, type JuiceboxHealthFacts } from '../services/juiceboxDataHealth';
import type { OutreachSummary } from '../types/outreach';

const HOUR_MS = 3_600_000;

export function useJuiceboxDataHealth(): { summary: OutreachSummary; facts: JuiceboxHealthFacts; reload: () => Promise<void> } {
  const source = useOutreachSource();
  // A new week starts on the hour at most.
  const hour = Math.floor(Date.now() / HOUR_MS);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const heldWindow = useMemo(() => juiceboxHeldWindow(source, new Date()), [source, hour]);
  const summary = useOutreach(heldWindow, { followFilters: false });
  const facts = useMemo(() => juiceboxHealthFacts(summary), [summary]);
  // Read the outreach again (the card's "Try again" after a failed read).
  const reload = useOutreachReload();
  return { summary, facts, reload };
}
