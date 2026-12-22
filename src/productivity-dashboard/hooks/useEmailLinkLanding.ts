import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { dropEmailLandingParams, emailLinkPathKind, readEmailLanding } from '../../lib/emailLink';
import { trackEvent } from '../services/analyticsService';
import { markNavVia } from '../services/tabViewPayload';

/**
 * A link from the Monday email (lib/emailLink): read once, from the address the
 * app opened on, before anything rewrites the query. Once the workspace is
 * known it records one email_link_opened, marks the screen's tab_view as
 * reached by email, and drops ?src and ?wk from the address (every other
 * parameter stays). The shell's filter-to-URL write drops them too
 * (dropEmailLandingParams), so whichever write lands last, they are gone.
 *
 * Call it in the shell before the filter-to-URL and tab_view effects: effects
 * run in the order they are declared, and the tab_view effect takes the marker.
 */
export function useEmailLinkLanding(orgId: string | null | undefined): void {
  const location = useLocation();
  const navigate = useNavigate();
  const [landing] = useState(() => readEmailLanding(location.search));
  const landingPath = useRef(location.pathname);
  const recorded = useRef(false);

  useEffect(() => {
    if (!landing || recorded.current || !orgId) return;
    recorded.current = true;
    trackEvent('email_link_opened', { wk: landing.wk, path_kind: emailLinkPathKind(landingPath.current) });
    markNavVia('email', location.pathname);
    const rest = dropEmailLandingParams(location.search);
    const current = location.search.startsWith('?') ? location.search.slice(1) : location.search;
    if (rest !== current) {
      navigate({ pathname: location.pathname, search: rest ? `?${rest}` : '', hash: location.hash }, { replace: true, state: location.state });
    }
    // Once per landing: later navigations are the app's own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId]);
}
