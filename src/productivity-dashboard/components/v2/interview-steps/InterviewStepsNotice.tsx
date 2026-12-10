/**
 * InterviewStepsNotice — the shell strip that asks an admin about interview
 * steps that aren't cleanly mapped (docs/interview-steps-2026-10-11.md, S3).
 * Admins only. "Not now" hides it for the session until another step needs
 * an answer. Hidden on Settings › Interview steps, which lists the same steps.
 */
import React, { useMemo, useState } from 'react';
import { ListTree } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from '../../common/controls';
import { useAuth } from '../../../../contexts/AuthContext';
import { InterviewStepsQuestion } from './InterviewStepsQuestion';
import { useInterviewSteps } from './useInterviewSteps';

const DISMISS_KEY = 'platovue.interviewSteps.dismissed';

function readDismissed(): string | null {
  try { return sessionStorage.getItem(DISMISS_KEY); } catch { return null; }
}

function writeDismissed(value: string) {
  try { sessionStorage.setItem(DISMISS_KEY, value); } catch { /* session storage is a convenience only */ }
}

export function InterviewStepsNotice() {
  const { canManageMembers } = useAuth();
  if (!canManageMembers) return null;
  return <AdminInterviewStepsNotice />;
}

function AdminInterviewStepsNotice() {
  const { needsAnswer } = useInterviewSteps();
  const location = useLocation();
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const signature = useMemo(() => needsAnswer.map(r => r.kit).sort().join('|'), [needsAnswer]);
  const [dismissed, setDismissed] = useState(readDismissed);

  const onSettingsPage = location.pathname.startsWith('/settings/interview-steps');
  const openSettings = () => { setAsking(false); navigate('/settings/interview-steps'); };
  const show = needsAnswer.length > 0 && dismissed !== signature && !onSettingsPage;

  return (
    <>
      {show && (
        <div className="px-4 md:px-6 pt-4" role="status" aria-live="polite">
          <div
            className="glass-panel p-3 md:p-4 flex flex-col gap-3 md:flex-row md:items-center"
            style={{ borderLeft: '4px solid hsl(var(--warning))' }}
            data-testid="interview-steps-notice"
          >
            <ListTree className="w-4 h-4 shrink-0 text-muted-foreground hidden md:block" aria-hidden="true" />
            <p className="text-sm text-foreground grow min-w-0">
              {needsAnswer.length === 1
                ? <>One interview step isn't mapped for your reporting yet: <span className="font-semibold">{needsAnswer[0].label}</span>.</>
                : <>{needsAnswer.length} interview steps aren't mapped for your reporting yet.</>}
              <span className="text-muted-foreground"> Until you answer, each counts at the stage Greenhouse places it.</span>
            </p>
            <div className="flex gap-2 w-full md:w-auto">
              <Button variant="primary" size="sm" className="w-full md:w-auto" onClick={() => setAsking(true)}>Answer now</Button>
              <Button variant="ghost" size="sm" className="w-full md:w-auto" onClick={() => { writeDismissed(signature); setDismissed(signature); }}>Not now</Button>
            </div>
          </div>
        </div>
      )}
      {asking && <InterviewStepsQuestion onClose={() => setAsking(false)} onOpenSettings={openSettings} />}
    </>
  );
}
