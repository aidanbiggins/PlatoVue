// The email interview-steps-notify sends an admin (docs/interview-steps-2026-10-11.md,
// S5): the steps, the owner's choices, where to answer. Step names,
// counts and dates only; never candidate data.

export interface Step {
  kit: string;
  label: string;
  cards: number;
  cards_without_stage: number;
  bookings: number;
  greenhouse_stage: string | null;
  last_seen: string;
}

const AS_A: Record<string, string> = { SCREEN: 'a recruiter screen', HM_SCREEN: 'an HM screen', ONSITE: 'an onsite', FINAL: 'a final interview' };

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** Where a step's scorecards count now: Greenhouse's stage, and none for a card with no stage. */
function nowLine(s: Step): string {
  const asA = s.greenhouse_stage ? AS_A[s.greenhouse_stage] : undefined;
  if (!asA || s.cards_without_stage >= s.cards) return 'none of them count now (no stage in Greenhouse)';
  if (s.cards_without_stage === 0) return `${s.cards === 1 ? 'it counts' : 'they count'} now as ${asA}`;
  return `${s.cards_without_stage.toLocaleString('en-US')} have no stage in Greenhouse and count nowhere; the rest count as ${asA}`;
}

function stepLine(s: Step): string {
  const cards = `${s.cards.toLocaleString('en-US')} scorecard${s.cards === 1 ? '' : 's'}`;
  const booked = s.bookings === 0 ? 'never booked in Greenhouse' : `booked ${s.bookings.toLocaleString('en-US')} time${s.bookings === 1 ? '' : 's'}`;
  return `${s.label}: ${cards}, ${booked}; ${nowLine(s)}. Last seen ${shortDate(s.last_seen)}.`;
}

/** The email for one admin: the owner's choices, then where to answer. */
export function composeEmail(orgName: string, steps: Step[], appUrl: string): { subject: string; text: string; html: string } {
  const one = steps.length === 1;
  const subject = one ? `PlatoVue: an interview step needs your answer` : `PlatoVue: ${steps.length} interview steps need your answer`;
  const link = `${appUrl.replace(/\/+$/, '')}/settings/interview-steps`;
  const intro = `We're seeing ${one ? 'an interview step' : 'interview steps'} in Greenhouse that ${one ? "hasn't" : "haven't"} been cleanly mapped for your reporting in ${orgName}:`;
  const choices = [
    'Count it as its own step: a recruiter screen, HM screen, onsite or final interview.',
    'Count it like another step you pick.',
    'Ignore it, so it counts in no interview number.',
    'For a step that is not an interview, such as a lunch or a walk-out, turn on No scorecard: it stays on the calendar under whoever covered it, but never owes a scorecard or counts as an interview.',
  ];
  const until = 'Until you answer, each counts at the stage Greenhouse places it.';
  const change = 'You can always change this in Settings › Interview steps, where you can also get these emails daily, weekly or not at all.';
  const text = [
    intro, '',
    ...steps.map(s => `- ${stepLine(s)}`), '',
    `Where should ${one ? 'it' : 'each'} count?`,
    ...choices.map((c, i) => `${i + 1}. ${c}`), '',
    until, '',
    `Answer in PlatoVue: ${link}`, '',
    change,
  ].join('\n');
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:24px">
<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${escapeHtml(intro)}</p>
<ul style="margin:0 0 16px;padding-left:20px;font-size:14px;line-height:1.5">${steps.map(s => `<li style="margin-bottom:6px">${escapeHtml(stepLine(s))}</li>`).join('')}</ul>
<p style="margin:0 0 8px;font-size:15px;line-height:1.5;font-weight:600">Where should ${one ? 'it' : 'each'} count?</p>
<ol style="margin:0 0 16px;padding-left:20px;font-size:14px;line-height:1.5">${choices.map(c => `<li>${escapeHtml(c)}</li>`).join('')}</ol>
<p style="margin:0 0 20px;font-size:14px;line-height:1.5;color:#4b5563">${escapeHtml(until)}</p>
<p style="margin:0 0 20px"><a href="${link}" style="display:inline-block;background:#f59e0b;color:#111827;text-decoration:none;font-weight:600;font-size:14px;padding:12px 18px;border-radius:8px">Answer in PlatoVue</a></p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#6b7280">${escapeHtml(change)}</p>
</div></body></html>`;
  return { subject, text, html };
}

