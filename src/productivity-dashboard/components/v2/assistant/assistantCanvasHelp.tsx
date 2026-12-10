// The Ask PlatoVue page's help drawer. The three takes live in the page
// drawer (ASSISTANT_MODE_LABELS); their lanes are useSoWhat's LANE_FOR_MODE
// (quick take and what next are quick, a deep dive is deep) and the lanes'
// steps are assistantService's (one call; plan, answer, one repair).

import React from 'react';
import type { HelpContent } from '../../common/HelpDrawer';
import { ASSISTANT_MODE_LABELS } from '../../../types/soWhatTypes';

function Def({ k, v }: { k: string; v: string }) {
  return (
    <div className="py-1.5 border-b border-border/40 last:border-0">
      <span className="text-foreground">{k}</span>
      <span className="text-muted-foreground"> — {v}</span>
    </div>
  );
}

export const ASSISTANT_CANVAS_HELP: HelpContent = {
  whatYouSee:
    'One place to ask about the whole workspace. Pick a starter question or type your own. Answers come back as numbers, tables, charts and next steps, each read from your own requisitions, candidates and events. A conversation you started in a page\'s Ask PlatoVue drawer carries over here. Export data pack downloads summary numbers only: people appear as Recruiter N and Manager N, and there are no candidate names.',
  howItWorks: (
    <div>
      <p className="mb-2">On each page, the Ask PlatoVue drawer offers three takes:</p>
      <Def k={ASSISTANT_MODE_LABELS['quick-take']} v="one fast pass over the page you are on, on the cheaper model." />
      <Def k={ASSISTANT_MODE_LABELS['what-next']} v="the next steps for the page you are on, also one fast pass." />
      <Def k={ASSISTANT_MODE_LABELS['deep-dive']} v="plans what it needs, answers, then fixes anything it could not back up, on the model your organization trusts. Slower." />
      <Def k="Built-in" v="no model wrote this answer. AI is off, or the model failed, so PlatoVue answered from its own rules." />
    </div>
  ),
  whatToLookFor: [
    'Numbers in an answer: each comes from your data, and opens the rows behind it',
    'Answers marked Built-in, and the note that says why',
  ],
  watchOutFor: [
    'The model points at numbers; it never works them out. A number it cannot back is left out',
    'With AI off, only the questions PlatoVue knows how to answer get a full answer. Add a key in Settings › AI assistance for the rest',
  ],
};
