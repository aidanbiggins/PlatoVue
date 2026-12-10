/**
 * The Blueprint section as a model sees it. The model must never work a plan
 * out itself (it points at numbers, the app plots them), and the raw section
 * holds rates, gaps and fill days it would have to combine. So at ask time
 * the section is replaced by the plan for the question asked, already placed
 * by the same code the page and the no-AI answer use (blueprintAsk), plus the
 * list of roles that can be planned. The no-AI answer keeps the full section.
 */

import type { AskFactPack } from '../../types/askTypes';
import { chooseRole, sectionRoles, summaryFromSection } from './blueprintAsk';
import { parseBlueprintQuestion, mentionsHiringPlan } from './blueprintQuestion';
import { parseDay } from './blueprintSummary';

const ASKED_NOTE = 'The Hiring Blueprint plan for the role, hires and start date in the question, placed by PlatoVue. Quote these numbers and cite their key paths; do not work out others.';

export function withBlueprintQuestion(pack: AskFactPack, question: string | undefined): AskFactPack {
  const section = pack.blueprint;
  if (!section) return pack;
  const compact = {
    available: section.available,
    ...(section.unavailable_reason ? { unavailable_reason: section.unavailable_reason } : {}),
    as_of: section.as_of,
    roles: [],
    fill_days: {},
    levels: {},
    roles_available: sectionRoles(section),
  };
  if (!section.available || !question || !mentionsHiringPlan(question)) return { ...pack, blueprint: compact };

  const kickoff = parseDay(section.as_of)!;
  const parsed = parseBlueprintQuestion(question, { functions: compact.roles_available.map(r => r.function), levelsOf: fn => section.levels[fn] ?? [], kickoff });
  if (!parsed.function) return { ...pack, blueprint: compact };
  const choice = chooseRole(section, parsed.function, parsed.level);
  if (!choice) return { ...pack, blueprint: compact };
  const summary = summaryFromSection(section, choice, { hires: parsed.hires, target: parsed.target, confidence: parsed.confidence });
  return {
    ...pack,
    blueprint: {
      ...compact,
      asked: { note: ASKED_NOTE, summary, thin_level: choice.thinLevel, hires_capped: parsed.hiresCapped, unread_time: parsed.unreadTime },
    },
  };
}
