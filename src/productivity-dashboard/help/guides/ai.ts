/**
 * AI and connected apps: your own key, Ask PlatoVue, Claude and other apps,
 * and what reaches an AI provider. Every claim was checked against the code
 * listed in each article's `sources`.
 */
import type { HelpArticle } from '../types';

export const AI_ARTICLES: HelpArticle[] = [
  {
    id: 'ai-keys',
    title: 'Add your own AI key',
    area: 'ai',
    summary: 'How do I turn on AI answers with my own OpenAI or Anthropic key?',
    keywords: ['ai', 'api key', 'key', 'byok', 'bring your own key', 'openai', 'anthropic', 'claude', 'gemini', 'gpt', 'model', 'provider', 'quick model', 'deep model', 'enable ai', 'turn on ai', 'turn off ai', 'ai off', 'save key', 'clear key', 'redact', 'organization key'],
    audience: 'admin',
    sections: [
      {
        heading: 'Why a key',
        paragraphs: [
          'PlatoVue does not bring its own AI. You bring a key from an AI provider, and the provider charges your account. This is called bring your own key.',
          'An organization admin adds the key in Settings › AI assistance.',
        ],
        links: [{ label: 'AI assistance settings', route: '/settings/ai' }],
      },
      {
        heading: 'Set it up',
        bullets: [
          'Pick a provider: OpenAI, Anthropic, Google Gemini or OpenAI-Compatible. The compatible option also needs a base URL, and the host must be on the approved list.',
          'Paste your API key and press Test. PlatoVue asks the provider for its model list with your key. That proves the key works.',
          'Choose a Quick model and a Deep model. Quick runs quick takes and follow-ups. Deep runs Deep Dive research. Each shows an approximate price when one is on file.',
          'Press Save.',
        ],
      },
      {
        heading: 'Where the key is kept',
        paragraphs: [
          'By default the key lives in your browser session only. It survives a page reload in the same tab and is dropped when you close the tab.',
          'To keep it, tick "Save API key for future sessions". The key is then encrypted on PlatoVue\'s server. You can save it for you only. An admin can also share it with the entire organization, so every member can use the AI features without their own key.',
          'Clear config removes the key from this session and from the saved copy.',
        ],
      },
      {
        heading: 'Turning AI on and off',
        paragraphs: [
          '"Use AI features" is a checkbox on the same page. Off means pages answer from built-in logic, with no model involved. The sidebar account menu also has an AI switch once a key is set.',
          'PlatoVue still works fully with AI off. Only the written answers and summaries change.',
        ],
        links: [{ label: 'Ask PlatoVue', article: 'ask-platovue' }, { label: 'What reaches the AI provider', article: 'ai-privacy' }],
      },
    ],
    sources: [
      'components/v2/AiSettingsTabV2.tsx (provider list, Test, Quick/Deep model rows, "Save API key for future sessions", Share with entire organization, Clear config, "Use AI features")',
      'types/aiTypes.ts:PROVIDER_LABELS',
      'hooks/useAiConfig.ts (sessionStorage only, header comment)',
      'services/orgAiKeyService.ts + supabase/functions/ai-vault-crypto (server-side AES-GCM)',
      'components/v2/PrivacyPolicyTab.tsx ("Key storage")',
      'components/v2/AppSidebar.tsx (account menu AI switch comment)',
      'components/v2/settingsNav.tsx (ai-settings is admin only)',
      'DROPPED: passphrase vault and "no recovery" - the settings page uses server-side encryption; the passphrase hook (useAiVault) is not wired to any current screen',
    ],
  },

  {
    id: 'ask-platovue',
    title: 'Ask PlatoVue',
    area: 'ai',
    summary: 'How do I ask PlatoVue a question about my hiring data?',
    keywords: ['ask', 'ask platovue', 'explain this page', 'explain', 'assistant', 'ai', 'question', 'chat', 'quick take', 'what to do next', 'deep dive', 'dig deeper', 'canvas', '/ask', 'quick', 'deep', 'lane', 'answers', 'sources', 'citations', 'built-in', 'without ai', 'follow-up'],
    sections: [
      {
        heading: 'Two places to ask',
        bullets: [
          'Explain this page, in the sidebar under Ask PlatoVue, opens a drawer about the page you are on. On a phone it is the lightbulb icon in the top bar, on pages that have something to explain.',
          'The Ask PlatoVue page, at /ask, is the full-width version over the whole workspace. A conversation you began in a page drawer carries over and starts with "Continuing from" the page. On a laptop the header names what the answers cover; on a phone it says so only when your filters narrow it, and Clear conversation and Export data pack are in the ⋯ menu.',
          'Export data pack downloads the numbers behind the answers: summary numbers only. People appear as Recruiter N and Manager N. No candidate names.',
        ],
        links: [{ label: 'Ask PlatoVue page', route: '/ask' }],
      },
      {
        heading: 'In the drawer',
        paragraphs: ['Pick one of three takes, or type a question:'],
        bullets: [
          'Quick take. One fast pass over the page, on the cheaper model.',
          'What to do next. The next steps for the page, also one fast pass.',
          'Deep dive. It plans what it needs, answers, then fixes anything it could not back up. It uses the model your organization trusts, and it is slower.',
          'A typed question. Turn on "Dig deeper" to send it to the deep model instead of the quick one. Enter sends.',
        ],
      },
      {
        heading: 'What an answer looks like',
        paragraphs: [
          'Answers come back as numbers, tables, charts and next steps, not only text. The model points at the numbers. PlatoVue reads them from your data and draws them. If it cannot back a number, it leaves it out.',
          'A Sources list under the answer shows each cited value. Links in an answer open the page the number came from. The footer shows the model, the tokens used and an approximate cost.',
          'If your numbers change while you read, the answer says so and offers Ask again.',
        ],
        links: [{ label: 'Every number opens its rows', article: 'every-number-opens-its-rows' }],
      },
      {
        heading: 'With AI off',
        paragraphs: [
          'If no key is set, or the model fails, you still get an answer. PlatoVue answers from its own rules, and the answer is marked Built-in with a note that says why.',
          'On a page, with AI off, a typed question is answered on the full Ask page. Only the questions PlatoVue knows how to answer get a full answer. Add a key for the rest.',
        ],
        links: [{ label: 'Add your own AI key', article: 'ai-keys' }],
      },
    ],
    sources: [
      'components/v2/SoWhatPanel.tsx (drawer: modes, Dig deeper, Open full canvas, AI-off notice, guidedOnPage hand-off)',
      'types/soWhatTypes.ts:ASSISTANT_MODE_LABELS',
      'components/v2/SoWhatButton.tsx (placement)',
      'components/v2/assistant/assistantCanvasHelp.tsx (mode definitions, Built-in)',
      'components/v2/assistant/AssistantCanvas.tsx ("Continuing from", "Whole workspace", Clear conversation)',
      'components/v2/assistant/AnswerBlocks.tsx (Sources, onOpenTab links)',
      'components/v2/assistant/answerFormat.ts (footer: model, tokens, cost)',
      'docs/assistant-rebuild-2026-09-13.md (lanes, model points / app plots)',
    ],
  },

  {
    id: 'connected-apps',
    title: 'Connect Claude to your PlatoVue numbers',
    area: 'ai',
    summary: 'How do I let Claude read my PlatoVue numbers, and how do I stop it?',
    keywords: ['claude', 'connector', 'mcp', 'connected apps', 'connect', 'integration', 'disconnect', 'revoke', 'approve', 'claude code', 'claude.ai', 'server address', 'consent', 'activity log', 'what can claude see', 'read only'],
    sections: [
      {
        heading: 'What it does',
        paragraphs: [
          'Once connected, Claude can answer questions with the same summary numbers your dashboard shows. You ask in Claude. Claude asks PlatoVue.',
        ],
        links: [{ label: 'Connected apps settings', route: '/settings/connected-apps' }],
      },
      {
        heading: 'Connect it',
        paragraphs: ['Open Settings › Connected apps. It shows the server address with a Copy button.'],
        bullets: [
          'In claude.ai: open Settings, then Connectors. Choose Add custom connector. Paste the server address. Sign in with your PlatoVue login and approve.',
          'In Claude Code: copy the command from the page, run it, then type /mcp and choose platovue to sign in.',
          'Every member can connect an app, not only admins.',
        ],
      },
      {
        heading: 'Approving',
        paragraphs: [
          'The approval page tells you what Claude will see and lets you tick the organizations to include. You need at least one. Choose Approve or Deny.',
        ],
      },
      {
        heading: 'What Claude can see',
        bullets: [
          'The numbers your dashboard shows, only for the organizations you ticked.',
          'Pay bands and offer pay (base, sign-on, equity), only if you are allowed to see pay.',
          'Never candidate names.',
          'Recruiter and hiring manager names show as "Recruiter N" and "Manager N". An admin can turn on "Show people names to AI connections" in Settings › Organization and access. Candidate names are still never shared.',
          'Every request is logged for your admins.',
        ],
      },
      {
        heading: 'Disconnect',
        paragraphs: [
          'Under "Your connected apps", choose Disconnect on the app and confirm. The app loses access right away. You can connect it again any time.',
          'Admins also see an Activity list of the last 50 requests from connected apps: when, who, which tool and the status. PlatoVue never stores the question or the answer.',
        ],
      },
    ],
    sources: [
      'components/v2/ConnectedAppsSettings.tsx (MCP_SERVER_URL, CLAUDE_CODE_COMMAND, steps, Disconnect dialog, Activity AUDIT_LIMIT = 50)',
      'components/connect/ConnectApprovePage.tsx (SEES, Organizations to include, Approve/Deny)',
      'components/v2/settingsNav.tsx (MEMBER_SETTINGS_IDS includes connected-apps)',
      'components/v2/OrgSettingsTabV2.tsx ("Show people names to AI connections" hint)',
      'docs/connect-claude.md',
      'DROPPED: "to change which organizations an app covers, disconnect and connect again" - not verifiable in the UI code',
    ],
  },

  {
    id: 'ai-privacy',
    title: 'What reaches an AI provider',
    area: 'ai',
    summary: 'Does PlatoVue send candidate names or personal data to AI companies?',
    keywords: ['privacy', 'pii', 'personal data', 'redaction', 'redact', 'mask', 'masking', 'data masking', 'screen share', 'screen sharing', 'candidate names', 'security', 'proxy', 'safe', 'gdpr', 'what is sent'],
    sections: [
      {
        heading: 'Candidate names are never sent',
        paragraphs: [
          'Candidate names are not in the data PlatoVue sends to a model. This holds whether redaction is on or off.',
        ],
      },
      {
        heading: 'Redaction',
        paragraphs: [
          'In Settings › AI assistance, "Redact personal data before sending to AI" is on by default. While it is on, recruiter and hiring manager names, emails and phone numbers in the data are replaced with placeholders.',
          'If you turn it off, those names, emails and phone numbers go as recorded. Candidate names still do not.',
          'The text you type into a question is sent as typed. Do not type personal data you do not want a provider to see.',
        ],
        links: [{ label: 'AI assistance settings', route: '/settings/ai' }],
      },
      {
        heading: 'How the request travels',
        paragraphs: [
          'AI requests go through a server-side proxy. The browser does not call the AI provider directly. Your key goes with each request to that proxy, which passes it to the provider. The proxy does not log or store the key.',
          'Your key is yours. Your provider bills it and applies its own data policy.',
        ],
        links: [{ label: 'Add your own AI key', article: 'ai-keys' }],
      },
      {
        heading: 'Hide names on your own screen',
        paragraphs: [
          'Settings › Data masking is a different thing. It changes what your screen shows. Recruiter and hiring manager names, and candidate names you can view, become pseudonyms like Person_04217. Emails and identifiers are masked too.',
          'It is useful for screen sharing, screenshots and demos. It is stored in your browser and does not affect other users. It does not change who may see candidate names. An admin sets that.',
        ],
        links: [{ label: 'Data masking', route: '/settings/data-masking' }, { label: 'Privacy policy', route: '/settings/privacy' }],
      },
      {
        heading: 'Claude and other connected apps',
        paragraphs: [
          'A connected app never sees candidate names or records, and sees people names only if an admin allows it.',
        ],
        links: [{ label: 'Connect Claude to your PlatoVue numbers', article: 'connected-apps' }],
      },
    ],
    sources: [
      'components/v2/AiSettingsTabV2.tsx (redactLine, "Redact personal data before sending to AI")',
      'components/v2/PrivacyPolicyTab.tsx (privacy-ai section: Candidate names, Routing, Key storage)',
      'supabase/functions/llm-proxy/index.ts (header: keys passed per request, never logged or stored)',
      'components/v2/DataMaskingSettingsV2.tsx (MASKED_ITEMS, display-only setting)',
      'components/connect/ConnectApprovePage.tsx (SEES)',
    ],
  },
];
