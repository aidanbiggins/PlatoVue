/**
 * How often an admin is emailed about interview steps that need an answer
 * (migration 116, interview_step_email_prefs). Each admin reads and sets only
 * their own; with no row the pacing is immediate, the owner's default: one
 * email as soon as steps are found.
 */
import { supabase } from '../../lib/supabase';

export type InterviewStepEmailPacing = 'immediate' | 'daily' | 'weekly' | 'off';
export const DEFAULT_INTERVIEW_STEP_PACING: InterviewStepEmailPacing = 'immediate';
const PACINGS = new Set<string>(['immediate', 'daily', 'weekly', 'off']);

/** This admin's pacing in the org; the default when none is saved. Throws when it cannot be read. */
export async function getInterviewStepEmailPacing(organizationId: string, userId: string): Promise<InterviewStepEmailPacing> {
  if (!supabase) return DEFAULT_INTERVIEW_STEP_PACING;
  const { data, error } = await supabase
    .from('interview_step_email_prefs')
    .select('pacing')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const pacing = (data as { pacing?: string } | null)?.pacing;
  return pacing && PACINGS.has(pacing) ? (pacing as InterviewStepEmailPacing) : DEFAULT_INTERVIEW_STEP_PACING;
}

/** Save this admin's pacing. Throws when the server refuses. */
export async function setInterviewStepEmailPacing(organizationId: string, userId: string, pacing: InterviewStepEmailPacing): Promise<void> {
  if (!supabase) throw new Error('Not connected to the server.');
  const { error } = await supabase
    .from('interview_step_email_prefs')
    .upsert({ organization_id: organizationId, user_id: userId, pacing, updated_at: new Date().toISOString() }, { onConflict: 'organization_id,user_id' });
  if (error) throw new Error(error.message);
}
