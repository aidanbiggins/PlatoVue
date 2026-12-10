/**
 * The Command Center's sections in reading order, one line each, for the
 * "On this page" list in its help drawer: a first-time reader learns what the
 * long page holds, and each name scrolls to its section. For an admin whose
 * org has published a structure the list also points at the Funnel report,
 * which is reached by link only.
 */
import React from 'react';
import { useNavigate } from 'react-router-dom';
import { InAppLink } from './common/InAppLink';
import { OUTLOOK_TITLE } from './commandCenterHelpers';
import { useAuth } from '../../../contexts/AuthContext';
import { useOrgStructure } from '../../hooks/useOrgStructure';
import { pageQuestion } from './pageMeta';

/** The sections in the order the page shows them, each with the id of the element that holds it. */
export const COMMAND_CENTER_SECTIONS: ReadonlyArray<{ name: string; line: string; targetId: string }> = [
  { name: 'Hires', line: 'Hires in the selected range, by week, against the prior period.', targetId: 'cc-hires-trend' },
  { name: 'Offers out', line: 'Every offer waiting on the candidate, soonest to lapse first, with the chance each is accepted, and who is at Offer with nothing sent yet.', targetId: 'cc-offers-out' },
  { name: 'Starts', line: 'Who starts this week and ahead, by recorded start date.', targetId: 'cc-starts' },
  { name: OUTLOOK_TITLE, line: 'Hiring runway: whether the screening under way will produce the hires needed. Top of funnel: outreach, when Juicebox is connected.', targetId: 'cc-section-outlook' },
  { name: 'Actions', line: 'The open action queue, by priority.', targetId: 'cc-section-actions' },
  { name: 'Bottlenecks & risks', line: 'Where hiring is stuck: zombie and stalled reqs, and slow hiring managers.', targetId: 'cc-bottlenecks' },
  { name: 'Health', line: 'Time to fill, days open, offers, accept rate, stalled reqs and hiring manager latency, with their targets.', targetId: 'cc-section-health' },
  { name: 'Pipeline funnel', line: 'How far the candidates who applied in the range got, or everyone in the pipeline today.', targetId: 'cc-section-funnel' },
  { name: 'Team capacity', line: 'Each recruiter’s workload against their capacity.', targetId: 'cc-section-capacity' },
];

/** What a Health tile measures, in the words the line uses, by tile id (commandCenterHelpers#mapOverviewToKPIs). */
const HEALTH_TILE_PHRASE: Record<string, string> = {
  ttf: 'time to fill',
  'days-open': 'days open',
  offers: 'offers',
  'accept-rate': 'accept rate',
  stalled: 'stalled reqs',
  'hm-latency': 'hiring manager latency',
  'pipeline-ratio': 'pipeline ratio',
};

/** The Health line, written from the tiles the section actually shows. */
export function healthLine(tileIds: ReadonlyArray<string>): string {
  const phrases = tileIds.map(id => HEALTH_TILE_PHRASE[id]).filter((p): p is string => !!p);
  if (phrases.length === 0) return COMMAND_CENTER_SECTIONS.find(s => s.name === 'Health')!.line;
  const list = phrases.length === 1 ? phrases[0] : `${phrases.slice(0, -1).join(', ')} and ${phrases[phrases.length - 1]}`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}, with their targets.`;
}

/** The Funnel report line: admins only, once a published structure exists (the report is built from it). */
function FunnelReportLine({ onNavigate }: { onNavigate: () => void }) {
  const structure = useOrgStructure();
  const navigate = useNavigate();
  if (!structure.version?.payload) return null;
  return (
    <p className="mt-2 border-t border-border/50 pt-2 text-sm text-foreground">
      Also:{' '}
      <InAppLink onClick={() => { onNavigate(); navigate('/pipeline-review'); }}>Funnel report</InAppLink>
      {' · '}{pageQuestion('tab:pipeline-review')}
    </p>
  );
}

/** The Funnel report pointer, for admins; mounted only while the help drawer is open. It closes the drawer before it navigates. */
export function CommandCenterAlso({ onNavigate }: { onNavigate: () => void }) {
  const { canManageMembers } = useAuth();
  return canManageMembers ? <FunnelReportLine onNavigate={onNavigate} /> : null;
}

/**
 * The page's sections for the help drawer's "On this page".
 * @param healthTileIds the Health tiles on screen, so the Health line names what is there; absent, the standing line
 * @param omit section names this reader does not have on the page (a member whose filters are fixed has no Team capacity)
 */
export function commandCenterOnThisPage(healthTileIds?: ReadonlyArray<string>, omit: ReadonlyArray<string> = []) {
  return COMMAND_CENTER_SECTIONS
    .filter(section => !omit.includes(section.name))
    .map(section => ({ ...section, line: section.name === 'Health' && healthTileIds ? healthLine(healthTileIds) : section.line }));
}
