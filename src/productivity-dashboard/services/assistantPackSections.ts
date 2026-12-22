/**
 * Per-question pack trimming.
 *
 * A fact pack is the whole dashboard. A question is about one corner of it.
 * Sending the whole pack on every turn costs tokens and buries the section the
 * answer needs, so this picks the sections the question is about, keeps the
 * always-on ones that frame any answer, and scrubs whatever survives before it
 * can leave the browser.
 *
 * The deep lane's plan call overrides the guess with `wanted`.
 */

import type { AssistantScope } from '../types/assistantTypes';
import type { PageFactPack } from '../types/soWhatTypes';
import type { AskFactPack } from '../types/askTypes';
import { PAYLOAD_LIMITS } from '../types/soWhatTypes';
import { scrubAndShrinkFactPack } from './soWhatScrubber';
import { scrubForAI } from './aiPiiGateway';
import { checkFactPackForPII } from './askFactPackService';
import { mentionsHiringPlan } from './blueprint/blueprintQuestion';

// ─────────────────────────────────────────────────────────────
// Limits
// ─────────────────────────────────────────────────────────────

/**
 * The assistant's page-pack limits. The "So what?" panel capped arrays at five
 * items because it only ever wrote prose; the assistant draws charts, so a
 * twelve-month trend has to survive the trim or the shape is a lie. The
 * character budget rises with it.
 */
// `PAYLOAD_LIMITS` is `as const`, so its literal type has to be re-asserted to
// carry different numbers into the same shrinker.
export const ASSISTANT_PAGE_LIMITS = {
  ...PAYLOAD_LIMITS,
  MAX_PAYLOAD_CHARS: 24_000,
  MAX_ARRAY_ITEMS: 24,
} as unknown as typeof PAYLOAD_LIMITS;

// ─────────────────────────────────────────────────────────────
// Always-on sections
// ─────────────────────────────────────────────────────────────

/**
 * Sections that frame any answer: what the data is, and the headline numbers
 * every question is implicitly compared against.
 */
const ALWAYS_ON = [
  'meta',
  'kpis',
  'control_tower',
  'summary',
  'overview',
  'on_track',
  'data_quality',
];

/**
 * What a workspace question falls back to when its own words name no section.
 *
 * "What's on fire right now?" names nothing, and the whole workspace pack is
 * ~14k tokens — a quick take does not need every requisition, source and
 * recruiter to answer it. These are what an unplaceable question is almost
 * always about: what is at risk, what to do, the headline numbers explained,
 * and the open roles needing attention (the phone's Today list). Page packs
 * are small, so page scope keeps sending everything.
 */
export const WORKSPACE_QUESTION_FALLBACK = ['risks', 'actions', 'explain', 'attention_roles'];

/**
 * Sections that never stand alone: a question that reaches only these
 * ("What needs attention this week?" names `attention_roles`) still gets the
 * fallback beside them, as it did before the section existed.
 */
const FALLBACK_COMPANIONS = new Set(['attention_roles']);

/** Words that carry no signal about which section a question is about. */
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'what', 'which', 'who', 'why', 'how', 'are', 'is', 'was', 'were',
  'our', 'my', 'me', 'we', 'you', 'this', 'that', 'from', 'into', 'about', 'show', 'tell', 'give',
  'any', 'all', 'has', 'have', 'had', 'can', 'should', 'would', 'could', 'does', 'did', 'do',
  'most', 'least', 'more', 'less', 'than', 'over', 'under', 'last', 'this', 'many', 'much',
  'there', 'here', 'now', 'get', 'got', 'see', 'look', 'know', 'need', 'want', 'like', 'just',
]);

/**
 * Question word → section-name tokens. A user says "hiring managers"; the pack
 * says `hiring_manager_ownership` and `hm_latency`. This is the bridge.
 */
const SYNONYMS: Record<string, string[]> = {
  // Hiring managers
  hm: ['hm', 'hiring_manager', 'manager'],
  hiring: ['hm', 'hiring_manager', 'manager'],
  manager: ['hm', 'hiring_manager', 'manager'],
  feedback: ['hm', 'hiring_manager', 'feedback', 'latency'],
  latency: ['hm', 'hiring_manager', 'latency'],
  // Sources and channels
  source: ['source', 'channel'],
  channel: ['source', 'channel'],
  referral: ['source', 'channel'],
  sourcer: ['source', 'sourcer', 'outreach'],
  inbound: ['source', 'channel'],
  // Outreach (Juicebox): people put into outreach, their replies, agent work.
  // "Reach out" is a phrase (REACH_OUT below): "reach our target" is not outreach.
  outreach: ['outreach'],
  juicebox: ['outreach'],
  reply: ['outreach'],
  sequence: ['outreach'],
  contacted: ['outreach'],
  agent: ['outreach'],
  sourcing: ['outreach', 'sourcer', 'source'],
  // Speed
  speed: ['velocity', 'time', 'ttf'],
  slow: ['velocity', 'time', 'ttf', 'bottleneck'],
  slowest: ['velocity', 'time', 'ttf', 'bottleneck'],
  fast: ['velocity', 'time', 'ttf'],
  fastest: ['velocity', 'time', 'ttf'],
  velocity: ['velocity', 'time', 'ttf'],
  time: ['velocity', 'time', 'ttf'],
  ttf: ['velocity', 'time', 'ttf'],
  day: ['velocity', 'time', 'ttf'],
  long: ['velocity', 'time', 'ttf'],
  quick: ['velocity', 'time'],
  // Offers
  offer: ['offer', 'accept', 'quality'],
  accept: ['offer', 'accept', 'quality'],
  acceptance: ['offer', 'accept', 'quality'],
  decline: ['offer', 'accept', 'quality'],
  // Capacity
  capacity: ['capacity', 'workload', 'utilization'],
  workload: ['capacity', 'workload', 'utilization'],
  utilization: ['capacity', 'workload', 'utilization'],
  bandwidth: ['capacity', 'workload', 'utilization'],
  overload: ['capacity', 'workload', 'utilization'],
  load: ['capacity', 'workload', 'utilization'],
  // Health and hygiene
  stalled: ['hygiene', 'health', 'risk'],
  zombie: ['hygiene', 'health', 'risk'],
  health: ['hygiene', 'health', 'risk'],
  hygiene: ['hygiene', 'health', 'risk'],
  ghost: ['hygiene', 'health', 'risk'],
  risk: ['hygiene', 'health', 'risk'],
  risky: ['hygiene', 'health', 'risk'],
  stuck: ['hygiene', 'health', 'risk', 'bottleneck'],
  // People
  recruiter: ['recruiter'],
  team: ['recruiter', 'capacity'],
  // Pipeline shape
  bottleneck: ['bottleneck', 'stage', 'funnel'],
  stage: ['bottleneck', 'stage', 'funnel'],
  sla: ['bottleneck', 'sla', 'stage'],
  pipeline: ['pipeline', 'funnel', 'candidate'],
  funnel: ['pipeline', 'funnel', 'velocity'],
  candidate: ['pipeline', 'funnel', 'candidate'],
  conversion: ['pipeline', 'funnel', 'conversion'],
  // Looking forward
  forecast: ['forecast'],
  predict: ['forecast'],
  projection: ['forecast'],
  hit: ['forecast', 'on_track'],
  target: ['forecast', 'on_track'],
  // What to do
  action: ['action', 'attention'],
  next: ['action', 'attention'],
  fix: ['action', 'attention'],
  // Outcomes
  hire: ['velocity', 'hire', 'forecast'],
  req: ['req', 'requisition', 'risk'],
  requisition: ['req', 'requisition', 'risk'],
  open: ['req', 'requisition'],
  quality: ['quality'],
};

/**
 * A synonym that does not hold in a question with these words: "date
 * sequences" and "dates out of sequence" are timestamps in order (Data
 * Health), not outreach sequences.
 */
const SYNONYM_NOT_WITH: Record<string, Set<string>> = {
  sequence: new Set(['date']),
};

/** "reach out", "reaching out", "reach-outs": outreach, said as a phrase. */
const REACH_OUT = { verb: /^reach(es|ed|ing)?$/, out: /^outs?$/ };

/**
 * Sections a question reaches only by naming them as a whole word (their
 * name, or a synonym that stands for it), never through a piece of a word
 * ("each" and "out" sit inside "outreach") nor the words of their rows.
 * Outreach rows are full of everyday words (week, people, status), and
 * outreach has no role: it must not ride along with a question about hires
 * or requisitions.
 */
const NAME_ONLY_SECTIONS = new Set(['outreach', 'blueprint']);
// (A hiring-plan question reaches `blueprint` by its phrases, not its words: mentionsHiringPlan.)

/** Row fields whose text names the thing a section is about. */
const LABEL_FIELDS = new Set(['label', 'title', 'name', 'stage', 'headline', 'category', 'metric']);

/** How deep to look for a matching label before giving up. */
const MAX_LABEL_DEPTH = 4;

// ─────────────────────────────────────────────────────────────
// Keyword extraction
// ─────────────────────────────────────────────────────────────

/** Drop the obvious plural so "offers" matches the `offer` synonym. */
function stem(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith('ses')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/** The words of a question that could name a pack section, plus their synonyms. */
export function questionTokens(question: string): string[] {
  if (typeof question !== 'string' || question.trim().length === 0) return [];
  // Every word, stop words included, so a phrase reads in order.
  const words = question
    .toLowerCase()
    .replace(/[^a-z0-9_\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1);

  const stems = new Set(words.map(stem));
  const tokens = new Set<string>();
  words.forEach((word, i) => {
    if (REACH_OUT.verb.test(word) && REACH_OUT.out.test(words[i + 1] ?? '')) tokens.add('outreach');
    if (STOP_WORDS.has(word)) return;
    const s = stem(word);
    tokens.add(word);
    tokens.add(s);
    if ([...(SYNONYM_NOT_WITH[s] ?? [])].some(w => stems.has(w))) return;
    for (const syn of SYNONYMS[s] ?? SYNONYMS[word] ?? []) tokens.add(syn);
  });
  if (mentionsHiringPlan(question)) tokens.add('blueprint');
  return [...tokens];
}

function nameMatches(key: string, tokens: string[]): boolean {
  const lower = key.toLowerCase();
  const parts = lower.split(/[_\-.]/).filter(Boolean).map(stem);
  // A two-letter token ("hm") only matches a whole word; anything shorter than
  // three characters matched as a substring drags in half the pack.
  return tokens.some(t => {
    if (t.length < 3) return parts.some(p => p === t);
    if (lower.includes(t)) return true;
    return parts.some(p => p === t || (p.length >= 3 && (p.includes(t) || t.includes(p))));
  });
}

function labelMatches(node: unknown, tokens: string[], depth = 0): boolean {
  if (depth > MAX_LABEL_DEPTH || node === null || node === undefined) return false;
  if (Array.isArray(node)) {
    return node.slice(0, 30).some(item => labelMatches(item, tokens, depth + 1));
  }
  if (typeof node !== 'object') return false;
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (LABEL_FIELDS.has(key) && typeof value === 'string') {
      const lower = value.toLowerCase();
      if (tokens.some(t => t.length > 2 && lower.includes(t))) return true;
    }
    if (nameMatches(key, tokens)) return true;
    if (labelMatches(value, tokens, depth + 1)) return true;
  }
  return false;
}

// ─────────────────────────────────────────────────────────────
// Section choice
// ─────────────────────────────────────────────────────────────

/**
 * Which top-level keys of `root` this question needs. Always-on keys first, in
 * the pack's own order, so the prompt reads the same way every time (and the
 * provider's prompt cache keeps hitting).
 */
export function chooseSections(
  root: Record<string, unknown>,
  question: string,
  wanted?: string[],
  /** Sections to keep when the question matches nothing. Omitted: keep everything. */
  noMatchFallback?: string[]
): string[] {
  const keys = Object.keys(root);
  const alwaysOn = keys.filter(k => ALWAYS_ON.includes(k));

  // The plan call names the sections; honour it, and keep the frame.
  if (Array.isArray(wanted) && wanted.length > 0) {
    const asked = new Set(
      wanted
        .filter((w): w is string => typeof w === 'string')
        .map(w => w.split('.')[0].trim())
    );
    const picked = keys.filter(k => asked.has(k));
    return keys.filter(k => alwaysOn.includes(k) || picked.includes(k));
  }

  // No question (the page modes) → the whole pack. Page packs are short, and a
  // "quick take" is about everything on the page.
  const tokens = questionTokens(question);
  if (tokens.length === 0) return keys;

  const matched = keys.filter(k => !alwaysOn.includes(k)
    && (NAME_ONLY_SECTIONS.has(k)
      ? tokens.includes(k.toLowerCase())
      : nameMatches(k, tokens) || labelMatches(root[k], tokens, 1)));

  // Nothing matched: the question is not about a section we can name. Keep the
  // caller's fallback where there is one, and everything where there is not.
  // A question that only reached a companion section is read the same way.
  if (matched.length === 0 || (noMatchFallback?.length && matched.every(k => FALLBACK_COMPANIONS.has(k)))) {
    if (!noMatchFallback?.length) return keys;
    return keys.filter(k => alwaysOn.includes(k) || noMatchFallback.includes(k));
  }

  return keys.filter(k => alwaysOn.includes(k) || matched.includes(k));
}

function pick(root: Record<string, unknown>, sections: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of sections) {
    if (key in root) out[key] = root[key];
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// Entry point
// ─────────────────────────────────────────────────────────────

export interface SelectedPack {
  /** The trimmed, scrubbed pack. A `PageFactPack` for page scope; a partial Ask pack for workspace scope. */
  pack: unknown;
  /** The top-level sections that survived, in pack order. */
  sections: string[];
  /**
   * PII the scrub did not remove. Non-empty means do not send this: the caller
   * falls back to the deterministic path, the way `sendAskQuery` does.
   */
  pii_violations: string[];
}

/**
 * Trim a scope's pack to the sections a question needs, then scrub it.
 *
 * Page packs go through `scrubAndShrinkFactPack` (PII scrub, array trim,
 * progressive shrink). Workspace packs go through `scrubForAI` and are then
 * checked with `checkFactPackForPII`, the same gate Ask uses.
 */
export function selectPackSections(
  question: string,
  scope: AssistantScope,
  wanted?: string[]
): SelectedPack {
  if (!scope || typeof scope !== 'object') {
    return { pack: {}, sections: [], pii_violations: [] };
  }

  if (scope.kind === 'page') {
    const pack = scope.pack as PageFactPack;
    const data = pack?.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      // Nothing to trim; scrub what there is and say so.
      const safe = scrubAndShrinkFactPack(pack ?? ({ data: {} } as PageFactPack), ASSISTANT_PAGE_LIMITS);
      return { pack: safe, sections: [], pii_violations: [] };
    }
    const root = data as Record<string, unknown>;
    const sections = chooseSections(root, question, wanted);
    const trimmed: PageFactPack = { ...pack, data: pick(root, sections) };
    const safe = scrubAndShrinkFactPack(trimmed, ASSISTANT_PAGE_LIMITS);
    // The shrink can drop a section; report what actually survived.
    const surviving = sections.filter(s => s in (safe.data as Record<string, unknown>));
    return { pack: safe, sections: surviving, pii_violations: [] };
  }

  const pack = scope.pack as AskFactPack;
  const root = (pack ?? {}) as unknown as Record<string, unknown>;
  const sections = chooseSections(root, question, wanted, WORKSPACE_QUESTION_FALLBACK);
  const trimmed = pick(root, sections);
  const safe = scrubForAI(trimmed);
  // `checkFactPackForPII` only reads `meta.sample_sizes` behind its own guard,
  // so a partial pack is safe to hand it; `meta` is always on regardless.
  let pii_violations: string[] = [];
  try {
    pii_violations = checkFactPackForPII(safe as unknown as AskFactPack);
  } catch {
    // A pack shape the checker cannot read is not proof of PII; treat a
    // checker failure as "unknown" rather than blocking the answer.
    pii_violations = [];
  }
  return { pack: safe, sections, pii_violations };
}
