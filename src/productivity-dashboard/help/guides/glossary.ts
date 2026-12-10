/**
 * Glossary: the words PlatoVue uses, in plain terms. The numbers (14, 30, 120,
 * 5, 10) are the product's own constants, quoted from the code listed in each
 * article's `sources`. Where the connector's glossary tool and the app agree,
 * these entries follow them.
 */
import type { HelpArticle } from '../types';

export const GLOSSARY_ARTICLES: HelpArticle[] = [
  {
    id: 'glossary-hiring-terms',
    title: 'Glossary: hiring terms',
    area: 'glossary',
    summary: 'What do requisition, pipeline, time to fill, offer and held interview mean here?',
    keywords: ['glossary', 'definition', 'define', 'meaning', 'what does mean', 'requisition', 'req', 'job', 'opening', 'pipeline', 'time to fill', 'ttf', 'hire', 'hires', 'offer', 'accept rate', 'pending offer', 'held interview', 'held', 'entered', 'week', 'source', 'channel', 'referral', 'sourced', 'agency'],
    sections: [
      {
        heading: 'Requisition (req)',
        paragraphs: ['An open job or role you are hiring for. A req can have more than one opening.'],
      },
      {
        heading: 'Pipeline',
        paragraphs: ['All the candidates moving through the stages for a req, or for a group of reqs.'],
      },
      {
        heading: 'Days open',
        paragraphs: [
          'Calendar days from the role\'s opened date to today, or to its close. It is blank when the opened date is missing. PlatoVue never makes up a date.',
          'The opened date is the role\'s first opening. Greenhouse moves a job\'s open date forward when it is reopened, so PlatoVue keeps the earliest date instead. A reopened role never reads as a new req, and its age does not start over.',
        ],
      },
      {
        heading: 'Time to fill (TTF)',
        paragraphs: [
          'Days from when a role\'s opening was opened to the day the candidate was hired. When the ATS records which opening a hire filled, PlatoVue starts the clock there. Hires without a measurable clock are left out of the median, not counted as zero.',
          'On the Data health page, a "true" time to fill leaves out zombie reqs by default, because a req that sat untouched makes time to fill look worse than the real hiring work.',
        ],
        links: [{ label: 'Data health', route: '/diagnose/data-health' }],
      },
      {
        heading: 'Offer states',
        bullets: [
          'Pending. The offer is out and no decision is recorded.',
          'Accepted. The candidate said yes.',
          'Declined. The candidate said no to the offer.',
          'Closed, no decision. The company closed the application after the offer went out.',
        ],
        paragraphs: [
          'Accept rate is accepted offers over decided offers, accepted plus declined. Pending offers and offers closed with no candidate decision are left out of the rate but counted in the total.',
        ],
        links: [{ label: 'Offers', route: '/diagnose/offers' }],
      },
      {
        heading: 'Source categories',
        paragraphs: [
          'PlatoVue groups the source names in your ATS into: Sourced, Applied (Job Board), Applied (Career Site), Referral, Internal, Agency, University and Unknown. For Agency, the agency\'s own name is kept.',
        ],
        links: [{ label: 'Source mix', route: '/diagnose/sources' }, { label: 'Sourcers', route: '/diagnose/sourcers' }],
      },
      {
        heading: 'Entered and held',
        paragraphs: [
          'A candidate enters a stage when any event records that stage as its destination. A candidate who moves on and later comes back counts again.',
          'An interview is held when the ATS marked it completed, or a scorecard was filed against the booked slot. An admin can also let a scorecard with no booking count, under Settings › Counting rules. A booking whose time passed with nothing completed and no scorecard is not held.',
          'Entered and held are different counts. A candidate moved into a stage with no interview held there is entered, not held. If the data records no interview at that stage, the held number is blank, not zero.',
        ],
        links: [{ label: 'Interview calendar', route: '/diagnose/interview-calendar' }, { label: 'Counting rules', route: '/settings/counting-rules' }],
      },
      {
        heading: 'Week',
        paragraphs: ['A week runs Monday to Sunday. The current week is partial. An admin sets the timezone that cuts weeks for AI answers and server reports, under Settings › Counting rules.'],
      },
    ],
    sources: [
      'CLAUDE.md glossary table (Requisition, Pipeline, Time to Fill)',
      'shared/mcpQueries.ts:reqDefinitions (days_open, source_mix, agencies) and funnelDefinitions (week, entered, held, not_counted)',
      'services/fillClock.ts (the opening a hire filled)',
      'types/dataHygieneTypes.ts:DEFAULT_HYGIENE_SETTINGS.excludeZombiesFromTTF = true',
      'components/v2/OffersTabV2.tsx (offer state labels, accept rate help text)',
      'shared/sourceCategory.ts:NormalizedSourceCategory',
      'components/v2/CountingRulesSettings.tsx (Interviews, Weeks and reports)',
    ],
  },

  {
    id: 'glossary-health-terms',
    title: 'Glossary: req health and ghost candidates',
    area: 'glossary',
    summary: 'What do stalled, zombie, at risk and ghost candidate mean?',
    keywords: ['glossary', 'definition', 'stalled', 'zombie', 'at risk', 'at-risk', 'active req', 'req health', 'ghost', 'ghost candidate', 'stagnant', 'abandoned', 'stuck', 'no activity', 'data health', 'pipeline gap', 'hygiene', 'thresholds', '14 days', '30 days', '120 days'],
    sections: [
      {
        heading: 'Req health marks',
        paragraphs: [
          'Only reqs with an Open status get a health mark. The marks look at the last candidate activity on the req. Activity is a candidate\'s stage change, a new candidate, or any event on the req.',
        ],
        bullets: [
          'Active. An open req that is not stalled, zombie or at risk.',
          'Stalled. No candidate activity for 14 to 30 days.',
          'Zombie. No candidate activity for 30 days or more. It inflates time to fill.',
          'At risk. Open 120 days or more with fewer than 5 candidates.',
        ],
        links: [{ label: 'Data health', route: '/diagnose/data-health' }],
      },
      {
        heading: 'Pipeline gap',
        paragraphs: [
          'On Open req status, a stage column with no one in it, where fewer than one person is expected to arrive from the stage before. It is only judged for roles with openings left to fill. It is not a separate day count.',
        ],
        links: [{ label: 'Open req status', route: '/open-req-status' }],
      },
      {
        heading: 'Ghost candidate',
        paragraphs: ['A candidate stuck in one stage with no movement. Only active candidates on reqs that are open right now are judged.'],
        bullets: [
          'Stagnant. In the same stage 10 days or more.',
          'Abandoned. In the same stage 30 days or more.',
        ],
      },
      {
        heading: 'A note on the numbers',
        paragraphs: [
          'These are the standard thresholds. If a candidate has no stage-entry date, PlatoVue cannot tell how long they have been stuck, so it does not count them as stuck or as fine.',
        ],
        links: [{ label: 'Req health', article: 'req-health' }],
      },
    ],
    sources: [
      'types/dataHygieneTypes.ts:DEFAULT_HYGIENE_SETTINGS (zombie 30, stalled 14, ghost 10, atRiskDaysOpen 120, atRiskMinCandidates 5)',
      'services/reqHealthService.ts (assessReqHealth, isHealthAssessed, ghostStatusOf, ABANDONED_STAGE_DAYS = 30)',
      'components/v2/DataHealthTabV2.tsx:STATUS_DEFINITIONS',
      'shared/mcpQueries.ts:reqDefinitions.risk (pipeline_gap)',
    ],
  },

  {
    id: 'glossary-stages-and-outcomes',
    title: 'Glossary: stages and outcomes',
    area: 'glossary',
    summary: 'What are the standard stages, and how do reject, withdraw and decline differ?',
    keywords: ['glossary', 'definition', 'stage', 'stages', 'canonical stage', 'funnel', 'lead', 'applied', 'screen', 'hm screen', 'onsite', 'final', 'offer', 'hired', 'disposition', 'outcome', 'reject', 'rejected', 'withdraw', 'withdrew', 'withdrawn', 'decline', 'declined', 'transferred', 'terminal', 'stage mapping'],
    sections: [
      {
        heading: 'Canonical stage',
        paragraphs: [
          'Every ATS names its stages differently. PlatoVue turns them into one standard set so the same chart means the same thing for every team. The funnel runs in this order:',
        ],
        bullets: [
          'Lead',
          'Applied',
          'Screen (recruiter screen)',
          'HM Screen (hiring manager screen)',
          'Onsite',
          'Final',
          'Offer',
          'Hired',
        ],
        links: [{ label: 'Stage mapping', route: '/settings/stage-mapping' }],
      },
      {
        heading: 'Two ways a candidate leaves',
        paragraphs: ['Two more stages end the journey and sit outside the funnel: Rejected and Withdrew.'],
        bullets: [
          'Rejected. The company, recruiter or hiring manager said no to the candidate, at any stage.',
          'Withdrew. The candidate left the process before an offer.',
        ],
      },
      {
        heading: 'Declined',
        paragraphs: [
          'Declined is for offers. The candidate said no to an offer. A company never "declines" a candidate. It rejects them.',
        ],
        links: [{ label: 'Offers', route: '/diagnose/offers' }, { label: 'Recruiting terms', article: 'terminology' }],
      },
      {
        heading: 'Disposition',
        paragraphs: [
          'How an application ended, or that it has not: Active, Hired, Rejected or Withdrew. Transferred means the person moved to another req, and it is not a rejection.',
        ],
      },
      {
        heading: 'Dates on outcomes',
        paragraphs: [
          'A hire, rejection or withdrawal date comes only from the source data. If the data has an outcome but no date, the date stays blank, and PlatoVue shows "N/A" or "–" instead of a made-up date.',
        ],
      },
    ],
    sources: [
      'types/entities.ts:CanonicalStage, CandidateDisposition (and the Transferred comment)',
      'components/v2/commandCenterHelpers.ts:FUNNEL_STAGE_ORDER (labels)',
      'CLAUDE.md "Recruiting terminology" and "Data truth policy"',
      'shared/mcpQueries.ts:funnelDefinitions.stage_names (Screen = recruiter screen)',
    ],
  },

  {
    id: 'glossary-platovue-terms',
    title: 'Glossary: PlatoVue terms',
    area: 'glossary',
    summary: 'What do BYOK, fact pack, data window and master filters mean?',
    keywords: ['glossary', 'definition', 'byok', 'bring your own key', 'fact pack', 'data window', 'master filter', 'filters', 'evidence', 'drawer', 'command center', 'leader view', 'built-in', 'snapshot', 'live link', 'connector', 'mcp'],
    sections: [
      {
        heading: 'BYOK (bring your own key)',
        paragraphs: ['You supply the API key for an AI provider such as OpenAI or Anthropic. PlatoVue uses it for AI answers, and the provider bills your account.'],
        links: [{ label: 'Add your own AI key', article: 'ai-keys' }],
      },
      {
        heading: 'Fact pack',
        paragraphs: ['A precomputed snapshot of the numbers on a page or in the workspace. Ask PlatoVue answers from it. The model points at numbers in the pack, and PlatoVue reads them out. The model does not work them out.'],
        links: [{ label: 'Ask PlatoVue', article: 'ask-platovue' }],
      },
      {
        heading: 'Built-in answer',
        paragraphs: ['An answer written by PlatoVue\'s own rules, with no AI model. You see it when AI is off or the model fails.'],
      },
      {
        heading: 'Master filters',
        paragraphs: ['The one filter bar that sets the date range and the groups for the whole app. Pages follow it and do not add their own pickers.'],
        links: [{ label: 'Filters and date range', article: 'filters' }],
      },
      {
        heading: 'Data window',
        paragraphs: ['How far back PlatoVue loads data for everyone. An admin sets it in Settings › Counting rules.'],
        links: [{ label: 'Data window and freshness', article: 'data-window-and-freshness' }],
      },
      {
        heading: 'Snapshot and live link',
        paragraphs: ['A snapshot link shows a page as it was when you made it. A live link shows a dated copy of the same scope, and the reader sees when its numbers were built.'],
        links: [{ label: 'Sharing', article: 'sharing' }],
      },
    ],
    sources: [
      'CLAUDE.md glossary table (BYOK, Fact Pack) and Ask PlatoVue section',
      'components/v2/assistant/assistantCanvasHelp.tsx (Built-in)',
      'components/v2/leader/LeaderViewV2.tsx (snapshot/live descriptions)',
      'components/v2/CountingRulesSettings.tsx (Data window)',
    ],
  },
];
