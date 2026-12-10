/**
 * MovedToPageLine — the one muted line that stands where a panel used to be,
 * pointing at the page that now owns it ("Offer acceptance lives on Offers.").
 *
 * The link is the other page's sidebar name (RELATED_PAGE_NAMES) and opens it
 * the way the Related line does (relatedPagePath). Renders nothing outside a
 * router (component tests render pages bare) or when the member may not open
 * the page.
 */
import React from 'react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { InAppLink } from './InAppLink';
import { relatedPageName, relatedPagePath } from './RelatedPages';
import { pageQuestion } from '../pageMeta';
import { useMemberAccess } from '../../../hooks/dashboardContextObject';
import { canOpenPage } from '../../../services/memberAccessService';

function MovedToPageLink({ navId, lead }: { navId: string; lead: string }) {
  const navigate = useNavigate();
  const question = pageQuestion(navId);
  return (
    // Inline text, not flex: a flex gap would also sit before the full stop.
    <p className="m-0 text-xs text-muted-foreground" data-moved-to={navId}>
      {lead}{' '}
      <InAppLink title={question ?? undefined} onClick={() => navigate(relatedPagePath(navId))}>
        <span className="font-medium">{relatedPageName(navId)}</span>
      </InAppLink>
      <span aria-hidden="true">.</span>
    </p>
  );
}

/** `lead` reads before the link, e.g. "Offer acceptance lives on". */
export function MovedToPageLine({ navId, lead }: { navId: string; lead: string }) {
  const inRouter = useInRouterContext();
  const access = useMemberAccess();
  if (!inRouter || !canOpenPage(access, navId)) return null;
  return <MovedToPageLink navId={navId} lead={lead} />;
}

export default MovedToPageLine;
