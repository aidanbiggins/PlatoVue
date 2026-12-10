/**
 * OverlayEntityLink — a name inside a drawer or modal that opens its page.
 *
 * The overlay closes first, then the page opens: the order every overlay link
 * here keeps (the visit drawer's names, the action's role link, the evidence
 * drawer's links); overlayHistory holds the navigation until the close lands.
 * A bare EntityLink would leave the overlay open over the page it opened when
 * the page underneath stays mounted (Command Center) or the link stays on the
 * same page (an interviewer's view on Interviewers).
 *
 * Without `onLeave`, or when the name renders as text (a placeholder id, links
 * off), it is EntityLink as is: a click on plain text never closes anything.
 */
import React from 'react';
import { EntityLink, type EntityLinkProps } from './common/EntityLink';

export function OverlayEntityLink({ onLeave, ...link }: EntityLinkProps & { onLeave?: () => void }) {
  if (!onLeave) return <EntityLink {...link} />;
  return (
    <span
      className="contents"
      onClickCapture={(event) => {
        // Only the link's own button leaves; EntityLink renders no button for text.
        const button = (event.target as Element).closest('button');
        if (button && event.currentTarget.contains(button)) onLeave();
      }}
    >
      <EntityLink {...link} />
    </span>
  );
}

export default OverlayEntityLink;
