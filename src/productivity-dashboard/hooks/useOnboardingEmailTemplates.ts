/**
 * Loads the onboarding emails' wording for the super-admin editor and carries
 * its save and test-send calls. Components go through here rather than
 * importing the service (service boundary). Only enable it for a super admin:
 * each load is audited server-side.
 */

import { useEffect, useState } from 'react';
import {
  fetchOnboardingEmailTemplates,
  saveOnboardingEmailTemplate,
  sendOnboardingEmailTest,
} from '../services/onboardingEmailTemplatesService';
import type { OnboardingEmailTemplate } from '../utils/onboardingEmailTemplate';

export type OnboardingEmailTemplatesLoad =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: OnboardingEmailTemplate[] };

export function useOnboardingEmailTemplates(enabled: boolean) {
  const [load, setLoad] = useState<OnboardingEmailTemplatesLoad>({ status: 'loading' });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setLoad({ status: 'loading' });
    fetchOnboardingEmailTemplates().then(
      data => { if (live) setLoad({ status: 'ready', data }); },
      () => { if (live) setLoad({ status: 'error' }); },
    );
    return () => { live = false; };
  }, [enabled]);
  return { load, save: saveOnboardingEmailTemplate, sendTest: sendOnboardingEmailTest };
}
