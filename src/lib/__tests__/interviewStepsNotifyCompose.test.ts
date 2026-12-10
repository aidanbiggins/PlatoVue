// The interview-steps-notify email lists the owner's choices, No scorecard
// among them (supabase/functions/interview-steps-notify/compose.ts).
import { composeEmail } from '../../../supabase/functions/interview-steps-notify/compose';

const steps = [{ kit: 'candidate lunch', label: 'Candidate Lunch', cards: 2, cards_without_stage: 2, bookings: 0, greenhouse_stage: null, last_seen: '2026-11-10T00:00:00Z' }];

test('the email offers No scorecard beside the three placements, in text and HTML', () => {
  const email = composeEmail('Acme', steps, 'https://app.platovue.com/');
  expect(email.text).toMatch(/^4\. For a step that is not an interview, such as a lunch or a walk-out, turn on No scorecard: it stays on the calendar under whoever covered it, but never owes a scorecard or counts as an interview\.$/m);
  expect(email.text).toMatch(/^3\. Ignore it, so it counts in no interview number\.$/m);
  expect(email.html).toContain('<li>For a step that is not an interview, such as a lunch or a walk-out, turn on No scorecard:');
  expect(email.text).toContain('https://app.platovue.com/settings/interview-steps');
});
