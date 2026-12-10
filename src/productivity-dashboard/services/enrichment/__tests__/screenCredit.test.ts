/**
 * screenCredit — who performed a screen: every recorded interviewer, else the
 * organizer, else nobody. The organizer (actor_user_id) is never rewritten.
 */

import { SCREEN_CREDIT_REASON, screenCreditOf } from '../screenCredit';

const screen = (actor: string, meta: Record<string, unknown> | null) => ({
  actor_user_id: actor,
  metadata_json: meta === null ? null : JSON.stringify(meta),
});

describe('screenCreditOf', () => {
  it('credits the recorded interviewer, not the organizer', () => {
    const e = screen('rec-1', { interviewer_ids: ['rec-2'] });
    expect(screenCreditOf(e)).toEqual({ performerIds: ['rec-2'], basis: 'interviewer' });
    expect(e.actor_user_id).toBe('rec-1');
  });

  it('credits the organizer once when they are also the interviewer', () => {
    expect(screenCreditOf(screen('rec-1', { interviewer_ids: ['rec-1'] }))).toEqual({ performerIds: ['rec-1'], basis: 'interviewer' });
  });

  it('credits every interviewer, each once', () => {
    expect(screenCreditOf(screen('rec-1', { interviewer_ids: ['rec-2', 'rec-3', 'rec-2'] })).performerIds).toEqual(['rec-2', 'rec-3']);
  });

  it('falls back to the organizer when no interviewer is recorded, and says so', () => {
    for (const meta of [null, {}, { interviewer_ids: [] }, { interviewer_ids: ['gh-hm-unknown'] }]) {
      const credit = screenCreditOf(screen('rec-1', meta));
      expect(credit).toEqual({ performerIds: ['rec-1'], basis: 'organizer' });
    }
    expect(SCREEN_CREDIT_REASON.organizer).toBe('Organized, no interviewer recorded');
  });

  it('credits nobody when neither is recorded', () => {
    expect(screenCreditOf(screen('gh-recruiter-unknown', null))).toEqual({ performerIds: [], basis: 'none' });
    expect(screenCreditOf(screen('gh-recruiter-unknown', { interviewer_ids: 'not a list' }))).toEqual({ performerIds: [], basis: 'none' });
    expect(screenCreditOf(screen('gh-recruiter-unknown', undefined as unknown as null))).toEqual({ performerIds: [], basis: 'none' });
  });

  it('reads a Greenhouse interviewer (gh-hm-<n>) as the same user in recruiter form (gh-recruiter-<n>)', () => {
    // persistUsers writes every Greenhouse user under both prefixes;
    // requisitions name recruiters in the recruiter form.
    const credit = screenCreditOf(screen('gh-recruiter-9', { interviewer_ids: ['gh-hm-7'] }));
    expect(credit).toEqual({ performerIds: ['gh-recruiter-7'], basis: 'interviewer' });
  });

  it('survives metadata that is not JSON', () => {
    expect(screenCreditOf({ actor_user_id: 'rec-1', metadata_json: '{nope' })).toEqual({ performerIds: ['rec-1'], basis: 'organizer' });
  });
});
