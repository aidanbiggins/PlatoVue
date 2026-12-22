/**
 * assistantPackSections — what the model gets to see.
 *
 * The contract: always-on sections stay, the question's own words pull in the
 * sections it is about, the deep plan's `wanted` overrides the guess, a page
 * mode with no question keeps the whole pack, and nothing leaves unscrubbed.
 */

import {
  ASSISTANT_PAGE_LIMITS,
  WORKSPACE_QUESTION_FALLBACK,
  chooseSections,
  questionTokens,
  selectPackSections,
} from '../assistantPackSections';
import type { AssistantScope } from '../../types/assistantTypes';
import type { PageFactPack } from '../../types/soWhatTypes';
import type { AskFactPack } from '../../types/askTypes';

// ─────────────────────────────────────────────────────────────
// Fixtures
// ─────────────────────────────────────────────────────────────

const WORKSPACE_ROOT: Record<string, unknown> = {
  meta: { generated_at: '2026-09-13', sample_sizes: { total_reqs: 40 } },
  control_tower: { kpis: { median_ttf: { value: 52 } } },
  explain: { time_to_offer: { value: 30 } },
  actions: { items: [] },
  risks: { top_risks: [{ title: 'Zombie requisitions', count: 6 }] },
  forecast: { hires_next_quarter: 8 },
  velocity: { hires_by_month: [{ month: '2026-01', hires: 3 }] },
  sources: { by_source: [{ source: 'Referral', hires: 4 }] },
  capacity: { utilization: 0.9 },
  recruiter_performance: { top_recruiters: [] },
  hiring_manager_ownership: { open_reqs_by_hm: [{ hm_label: 'Manager 1' }] },
  bottlenecks: { stages: [{ stage: 'ONSITE', dwell_days: 9 }] },
  glossary: [{ term: 'TTF', definition: 'Time to fill' }],
};

function workspaceScope(root: Record<string, unknown> = WORKSPACE_ROOT): AssistantScope {
  return { kind: 'workspace', pack: root as unknown as AskFactPack };
}

function pageScope(data: Record<string, unknown>): AssistantScope {
  const pack: PageFactPack = {
    page_id: 'capacity',
    page_label: 'Capacity Planning',
    generated_at: '2026-09-13T00:00:00.000Z',
    data,
    valid_key_paths: [],
    filter_context: {},
    data_quality: 'HIGH',
    sample_sizes: {},
  };
  return { kind: 'page', pack };
}

// ─────────────────────────────────────────────────────────────
// Keyword extraction
// ─────────────────────────────────────────────────────────────

describe('questionTokens', () => {
  it('stems the obvious plural and adds the synonyms', () => {
    const tokens = questionTokens('Which hiring managers are slowest on offers?');
    expect(tokens).toContain('hiring_manager');
    expect(tokens).toContain('hm');
    expect(tokens).toContain('velocity');
    expect(tokens).toContain('offer');
  });

  it('drops filler words', () => {
    expect(questionTokens('What is the most')).toEqual([]);
  });

  it('returns nothing for an empty question', () => {
    expect(questionTokens('')).toEqual([]);
    expect(questionTokens('   ')).toEqual([]);
    expect(questionTokens(undefined as unknown as string)).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────
// Section choice
// ─────────────────────────────────────────────────────────────

describe('chooseSections', () => {
  it('keeps meta and control_tower on every question', () => {
    const sections = chooseSections(WORKSPACE_ROOT, 'Which hiring managers are slowest?');
    expect(sections).toContain('meta');
    expect(sections).toContain('control_tower');
  });

  it('maps "hiring managers" onto the hiring-manager section', () => {
    const sections = chooseSections(WORKSPACE_ROOT, 'Which hiring managers are slowest to give feedback?');
    expect(sections).toContain('hiring_manager_ownership');
    expect(sections).not.toContain('sources');
    expect(sections).not.toContain('glossary');
  });

  it('maps "channels" onto sources', () => {
    expect(chooseSections(WORKSPACE_ROOT, 'Which channels bring the best hires?')).toContain('sources');
  });

  it('maps "why are we so slow" onto velocity and bottlenecks', () => {
    const sections = chooseSections(WORKSPACE_ROOT, 'Why are we so slow to hire?');
    expect(sections).toContain('velocity');
    expect(sections).toContain('bottlenecks');
  });

  it('maps "workload" onto capacity', () => {
    expect(chooseSections(WORKSPACE_ROOT, 'Is anyone overloaded on workload?')).toContain('capacity');
  });

  it('maps "stalled reqs" onto risks', () => {
    expect(chooseSections(WORKSPACE_ROOT, 'How many stalled reqs do we have?')).toContain('risks');
  });

  it('matches on a descendant label, not just the section name', () => {
    const root = { meta: {}, mystery: { rows: [{ label: 'Referral channel', hires: 3 }] }, other: { rows: [{ label: 'Nothing' }] } };
    const sections = chooseSections(root, 'How is referral doing?');
    expect(sections).toContain('mystery');
    expect(sections).not.toContain('other');
  });

  it('keeps the whole pack when the question matches nothing and no fallback is given', () => {
    const sections = chooseSections(WORKSPACE_ROOT, 'zzzz qqqq');
    expect(sections).toEqual(Object.keys(WORKSPACE_ROOT));
  });

  it('falls back to the named sections when the question matches nothing', () => {
    const sections = chooseSections(WORKSPACE_ROOT, 'zzzz qqqq', undefined, WORKSPACE_QUESTION_FALLBACK);
    expect(sections).toEqual(['meta', 'control_tower', 'explain', 'actions', 'risks']);
  });

  it('ignores the fallback once the question matches a section of its own', () => {
    const sections = chooseSections(WORKSPACE_ROOT, 'Which channels convert?', undefined, WORKSPACE_QUESTION_FALLBACK);
    expect(sections).toContain('sources');
    expect(sections).not.toContain('forecast');
  });

  it('keeps the whole pack when there is no question (the page modes)', () => {
    expect(chooseSections(WORKSPACE_ROOT, '')).toEqual(Object.keys(WORKSPACE_ROOT));
  });

  it('lets the deep plan override the guess, and still keeps the frame', () => {
    const sections = chooseSections(WORKSPACE_ROOT, 'Which hiring managers are slowest?', ['sources', 'forecast']);
    expect(sections).toContain('sources');
    expect(sections).toContain('forecast');
    expect(sections).toContain('meta');
    expect(sections).not.toContain('hiring_manager_ownership');
  });

  it('ignores a wanted section that does not exist, and reads a dotted path as its section', () => {
    const sections = chooseSections(WORKSPACE_ROOT, 'anything', ['velocity.hires_by_month', 'not_a_section']);
    expect(sections).toContain('velocity');
    expect(sections).not.toContain('not_a_section');
  });

  it("returns sections in the pack's own order, so the prompt is cache-stable", () => {
    const sections = chooseSections(WORKSPACE_ROOT, 'How are sources and capacity doing?');
    const order = Object.keys(WORKSPACE_ROOT);
    const indices = sections.map(s => order.indexOf(s));
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
  });
});

// ─────────────────────────────────────────────────────────────
// selectPackSections
// ─────────────────────────────────────────────────────────────

describe('selectPackSections — workspace scope', () => {
  it('trims to the matched sections and reports them', () => {
    const result = selectPackSections('Which hiring managers are slowest?', workspaceScope());
    expect(result.sections).toContain('hiring_manager_ownership');
    expect(Object.keys(result.pack as Record<string, unknown>)).toEqual(result.sections);
    expect(result.pii_violations).toEqual([]);
  });

  it('scrubs names and emails out of what it returns', () => {
    const root = {
      ...WORKSPACE_ROOT,
      hiring_manager_ownership: {
        open_reqs_by_hm: [{ hm_name: 'Dana Fowler', hm_label: 'Manager 1', contact: 'dana@example.com' }],
      },
    };
    const result = selectPackSections('Which hiring managers are slowest?', workspaceScope(root));
    const json = JSON.stringify(result.pack);
    expect(json).not.toContain('Dana Fowler');
    expect(json).not.toContain('dana@example.com');
    expect(result.pii_violations).toEqual([]);
  });

  it('reports a PII violation the scrub could not remove', () => {
    const root = { ...WORKSPACE_ROOT, risks: { note: 'Call 555-867-5309 about the offer' } };
    const result = selectPackSections('What are my risks?', workspaceScope(root));
    // Either the scrub removed it, or the checker reports it. Both are safe;
    // what must never happen is the raw number surviving unreported.
    const survived = JSON.stringify(result.pack).includes('555-867-5309');
    expect(survived && result.pii_violations.length === 0).toBe(false);
  });

  it('trims an unplaceable question to risks, actions and the frame', () => {
    // "What's on fire right now?" names no section, and the whole workspace pack
    // was 14k tokens on a quick take.
    const result = selectPackSections("What's on fire right now?", workspaceScope());
    expect(result.sections).toEqual(['meta', 'control_tower', 'explain', 'actions', 'risks']);
    expect(result.sections).not.toContain('velocity');
  });

  it('keeps the whole page pack for the same unplaceable question — page packs are small', () => {
    const result = selectPackSections("What's on fire right now?", pageScope({
      kpis: { hires: 4 },
      velocity: { hires_by_month: [] },
      sources: { by_source: [] },
    }));
    expect(result.sections).toEqual(['kpis', 'velocity', 'sources']);
  });

  it('honours the deep plan sections', () => {
    const result = selectPackSections('anything at all', workspaceScope(), ['sources']);
    expect(result.sections).toContain('sources');
    expect(result.sections).not.toContain('bottlenecks');
  });
});

describe('selectPackSections — page scope', () => {
  const data = {
    kpis: { utilization: { value: 0.92 } },
    recruiter_summaries: [{ recruiter_name: 'Priya Raman', reqs: 12 }],
    hm_friction: { top_slow_hms: [{ hm_label: 'Manager 2', days: 9 }] },
    weekly_trends: Array.from({ length: 40 }, (_, i) => ({ week: `w${i}`, hires: i })),
  };

  it('keeps the whole page pack for a page mode with no question', () => {
    const result = selectPackSections('', pageScope(data));
    expect(result.sections).toEqual(Object.keys(data));
  });

  it('returns a PageFactPack, not a bare data object', () => {
    const result = selectPackSections('', pageScope(data));
    const pack = result.pack as PageFactPack;
    expect(pack.page_id).toBe('capacity');
    expect(pack.data).toBeDefined();
    expect(Array.isArray(pack.valid_key_paths)).toBe(true);
  });

  it('trims to the matched section when there is a question', () => {
    const result = selectPackSections('Which hiring managers are slow?', pageScope(data));
    expect(result.sections).toContain('hm_friction');
    expect(result.sections).not.toContain('recruiter_summaries');
  });

  it('scrubs recruiter names out of the page pack', () => {
    const result = selectPackSections('', pageScope(data));
    expect(JSON.stringify(result.pack)).not.toContain('Priya Raman');
  });

  it('keeps enough of a trend for a chart to have a shape', () => {
    // The "So what?" limit of five items would flatten a 40-week trend into
    // nonsense; the assistant draws it, so it keeps 24.
    const result = selectPackSections('', pageScope(data));
    const trends = (result.pack as PageFactPack<typeof data>).data.weekly_trends;
    expect(trends.length).toBe(ASSISTANT_PAGE_LIMITS.MAX_ARRAY_ITEMS);
    expect(ASSISTANT_PAGE_LIMITS.MAX_ARRAY_ITEMS).toBeGreaterThanOrEqual(24);
  });

  it('survives a page pack with no data', () => {
    const scope = pageScope({}) as { kind: 'page'; pack: PageFactPack };
    (scope.pack as { data: unknown }).data = null;
    const result = selectPackSections('anything', scope);
    expect(result.sections).toEqual([]);
    expect(result.pii_violations).toEqual([]);
  });

  it('survives no scope at all', () => {
    const result = selectPackSections('anything', undefined as unknown as AssistantScope);
    expect(result.sections).toEqual([]);
  });
});

describe('outreach (Juicebox)', () => {
  // The outreach section's rows are full of everyday words: week, people, status.
  const ROOT: Record<string, unknown> = {
    ...WORKSPACE_ROOT,
    outreach: {
      status: 'ok',
      totals: { contacted: 4012, replied_so_far: 557 },
      weekly: [{ week_start: '2026-09-21', contacted: 900, replied_so_far: 80 }],
      people: [{ anonymized_label: 'Recruiter 3', contacted: 400, by_agents_no_one_approving: 250 }],
      definitions: [{ term: 'Put into outreach', definition: 'People put into an outreach sequence in the week.' }],
    },
  };

  it.each([
    'how is our juicebox outreach',
    'who is reaching out the most?',
    'what is our reply rate so far?',
    'how many people are still in sequences?',
    'how much are agents doing on their own?',
    'how many people were contacted last week?',
    'how are our sourcers doing?',
    'is sourcing working?',
  ])('"%s" selects outreach', (question) => {
    expect(chooseSections(ROOT, question, undefined, WORKSPACE_QUESTION_FALLBACK)).toContain('outreach');
  });

  it('sourcing brings the source and sourcer sections along', () => {
    expect(questionTokens('is sourcing working?')).toEqual(expect.arrayContaining(['outreach', 'sourcer', 'source']));
  });

  it.each([
    'who has the most offers',
    'how many hires did we make last week?',
    'which people are stuck in a stage?',
    'what is the status of our requisitions?',
  ])('"%s" does not pull outreach in on the words of its rows', (question) => {
    expect(chooseSections(ROOT, question, undefined, WORKSPACE_QUESTION_FALLBACK)).not.toContain('outreach');
  });

  // "each" and "out" sit inside "outreach"; "reach" and "sequences" mean other things.
  it.each([
    'How many hires did each recruiter make?',
    'Which offers are still out?',
    'What stands out this month?',
    'How many candidates dropped out after onsite?',
    'Which reqs have date sequences out of order?',
    'Which candidates have dates out of sequence?',
    'Which reqs have date-sequences out of order?',
    'Can we reach our hiring target?',
  ])('"%s" does not pull outreach in on a piece of a word', (question) => {
    expect(chooseSections(ROOT, question, undefined, WORKSPACE_QUESTION_FALLBACK)).not.toContain('outreach');
  });

  it('a question that names nothing else keeps the fallback rather than outreach', () => {
    expect(chooseSections(ROOT, 'What stands out?', undefined, WORKSPACE_QUESTION_FALLBACK))
      .toEqual(['meta', 'control_tower', 'explain', 'actions', 'risks']);
  });

  it('reach-outs and email sequences are outreach; date sequences are not', () => {
    expect(questionTokens('how many reach-outs last week?')).toContain('outreach');
    expect(questionTokens('who reached out the most?')).toContain('outreach');
    expect(questionTokens('how are our email sequences doing?')).toContain('outreach');
    const dates = questionTokens('How many invalid date sequences?');
    expect(dates).not.toContain('outreach');
    // The words stay, so a page section named for them still matches.
    expect(dates).toEqual(expect.arrayContaining(['date', 'sequence']));
  });

  it('a workspace question with no match falls back without outreach', () => {
    const sections = chooseSections(ROOT, "What's on fire right now?", undefined, WORKSPACE_QUESTION_FALLBACK);
    expect(sections).toEqual(['meta', 'control_tower', 'explain', 'actions', 'risks']);
    expect(WORKSPACE_QUESTION_FALLBACK).not.toContain('outreach');
  });

  it('a page mode with no question keeps outreach with the rest of the pack', () => {
    expect(chooseSections(ROOT, '')).toContain('outreach');
  });
});

describe('the roles needing attention reach the model for a needs-attention question', () => {
  const ROOT: Record<string, unknown> = {
    ...WORKSPACE_ROOT,
    attention_roles: { available: true, open_roles: 6, count: 2, top: [{ req_id: 'r1', req_title: 'Data Engineer', signals: [], business_days_without_movement: 4, waiting: 0 }] },
  };

  // What each question got before the section existed (the fallback), plus the section.
  it.each([
    'What needs attention this week?',
    'What should I focus on?',
    "What's on fire right now?",
  ])('%s', question => {
    expect(chooseSections(WORKSPACE_ROOT, question, undefined, WORKSPACE_QUESTION_FALLBACK)).toEqual(['meta', 'control_tower', 'explain', 'actions', 'risks']);
    expect(chooseSections(ROOT, question, undefined, WORKSPACE_QUESTION_FALLBACK)).toEqual(['meta', 'control_tower', 'explain', 'actions', 'risks', 'attention_roles']);
  });

  it('rides along with a question that names another section too', () => {
    expect(chooseSections(ROOT, 'Which actions need attention?', undefined, WORKSPACE_QUESTION_FALLBACK)).toEqual(['meta', 'control_tower', 'actions', 'attention_roles']);
  });

  it('stays out of a question about something else', () => {
    expect(chooseSections(ROOT, 'Which channels convert?', undefined, WORKSPACE_QUESTION_FALLBACK)).not.toContain('attention_roles');
  });
});
